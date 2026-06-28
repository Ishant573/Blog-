import { createHmac, pbkdf2Sync, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const publicDir = join(__dirname, "public");
const dataDir = join(__dirname, "data");
const dbPath = join(dataDir, "blog.sqlite");
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || "127.0.0.1";
const tokenSecret = process.env.AUTH_SECRET || "local-dev-secret-change-me";

if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true });

const db = new DatabaseSync(dbPath);
db.exec(`
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
`);

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml"
};

function hashPassword(password, salt = randomBytes(16).toString("hex")) {
  const hash = pbkdf2Sync(password, salt, 120000, 32, "sha256").toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  const [salt, hash] = storedHash.split(":");
  if (!salt || !hash) return false;
  const candidate = hashPassword(password, salt).split(":")[1];
  return timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(candidate, "hex"));
}

function base64url(input) {
  return Buffer.from(JSON.stringify(input)).toString("base64url");
}

function signToken(user) {
  const header = base64url({ alg: "HS256", typ: "JWT" });
  const payload = base64url({
    sub: user.id,
    name: user.name,
    email: user.email,
    exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24
  });
  const signature = createHmac("sha256", tokenSecret).update(`${header}.${payload}`).digest("base64url");
  return `${header}.${payload}.${signature}`;
}

function verifyToken(token) {
  const [header, payload, signature] = String(token || "").split(".");
  if (!header || !payload || !signature) return null;
  const expected = createHmac("sha256", tokenSecret).update(`${header}.${payload}`).digest("base64url");
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  if (!claims.exp || claims.exp < Math.floor(Date.now() / 1000)) return null;
  return db.prepare("SELECT id, name, email, created_at FROM users WHERE id = ?").get(claims.sub) || null;
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body)
  });
  res.end(body);
}

function sendError(res, status, message) {
  sendJson(res, status, { error: message });
}

async function readJson(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const err = new Error("Request body must be valid JSON.");
    err.status = 400;
    throw err;
  }
}

function requireAuth(req, res) {
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  const user = verifyToken(token);
  if (!user) {
    sendError(res, 401, "Please sign in to continue.");
    return null;
  }
  return user;
}

function publicUser(row) {
  return { id: row.id, name: row.name, email: row.email, createdAt: row.created_at };
}

function postWithAuthor(row) {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    author: { id: row.author_id, name: row.author_name, email: row.author_email },
    commentCount: row.comment_count
  };
}

function commentWithAuthor(row) {
  return {
    id: row.id,
    postId: row.post_id,
    body: row.body,
    createdAt: row.created_at,
    author: { id: row.author_id, name: row.author_name, email: row.author_email }
  };
}

function listPosts() {
  return db.prepare(`
    SELECT posts.*, users.id AS author_id, users.name AS author_name, users.email AS author_email,
      COUNT(comments.id) AS comment_count
    FROM posts
    JOIN users ON users.id = posts.user_id
    LEFT JOIN comments ON comments.post_id = posts.id
    GROUP BY posts.id
    ORDER BY posts.created_at DESC
  `).all().map(postWithAuthor);
}

function getPost(id) {
  const post = db.prepare(`
    SELECT posts.*, users.id AS author_id, users.name AS author_name, users.email AS author_email,
      COUNT(comments.id) AS comment_count
    FROM posts
    JOIN users ON users.id = posts.user_id
    LEFT JOIN comments ON comments.post_id = posts.id
    WHERE posts.id = ?
    GROUP BY posts.id
  `).get(id);
  if (!post) return null;
  const comments = db.prepare(`
    SELECT comments.*, users.id AS author_id, users.name AS author_name, users.email AS author_email
    FROM comments
    JOIN users ON users.id = comments.user_id
    WHERE comments.post_id = ?
    ORDER BY comments.created_at ASC
  `).all(id).map(commentWithAuthor);
  return { ...postWithAuthor(post), comments };
}

async function handleApi(req, res, url) {
  try {
    if (req.method === "POST" && url.pathname === "/api/auth/register") {
      const body = await readJson(req);
      const name = String(body.name || "").trim();
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (name.length < 2) return sendError(res, 400, "Name must be at least 2 characters.");
      if (!email.includes("@")) return sendError(res, 400, "Enter a valid email address.");
      if (password.length < 8) return sendError(res, 400, "Password must be at least 8 characters.");

      try {
        const result = db.prepare("INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)").run(name, email, hashPassword(password));
        const user = db.prepare("SELECT id, name, email, created_at FROM users WHERE id = ?").get(result.lastInsertRowid);
        return sendJson(res, 201, { token: signToken(user), user: publicUser(user) });
      } catch (error) {
        if (String(error.message).includes("UNIQUE")) return sendError(res, 409, "That email is already registered.");
        throw error;
      }
    }

    if (req.method === "POST" && url.pathname === "/api/auth/login") {
      const body = await readJson(req);
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
      if (!user || !verifyPassword(password, user.password_hash)) return sendError(res, 401, "Invalid email or password.");
      return sendJson(res, 200, { token: signToken(user), user: publicUser(user) });
    }

    if (req.method === "GET" && url.pathname === "/api/auth/me") {
      const user = requireAuth(req, res);
      if (!user) return;
      return sendJson(res, 200, { user: publicUser(user) });
    }

    if (req.method === "GET" && url.pathname === "/api/posts") {
      return sendJson(res, 200, { posts: listPosts() });
    }

    if (req.method === "POST" && url.pathname === "/api/posts") {
      const user = requireAuth(req, res);
      if (!user) return;
      const body = await readJson(req);
      const title = String(body.title || "").trim();
      const postBody = String(body.body || "").trim();
      if (title.length < 3) return sendError(res, 400, "Title must be at least 3 characters.");
      if (postBody.length < 10) return sendError(res, 400, "Post body must be at least 10 characters.");
      const result = db.prepare("INSERT INTO posts (user_id, title, body) VALUES (?, ?, ?)").run(user.id, title, postBody);
      return sendJson(res, 201, { post: getPost(result.lastInsertRowid) });
    }

    const postMatch = url.pathname.match(/^\/api\/posts\/(\d+)$/);
    if (postMatch && req.method === "GET") {
      const post = getPost(Number(postMatch[1]));
      if (!post) return sendError(res, 404, "Post not found.");
      return sendJson(res, 200, { post });
    }

    if (postMatch && req.method === "PUT") {
      const user = requireAuth(req, res);
      if (!user) return;
      const postId = Number(postMatch[1]);
      const post = db.prepare("SELECT * FROM posts WHERE id = ?").get(postId);
      if (!post) return sendError(res, 404, "Post not found.");
      if (post.user_id !== user.id) return sendError(res, 403, "Only the author can edit this post.");
      const body = await readJson(req);
      const title = String(body.title || "").trim();
      const postBody = String(body.body || "").trim();
      if (title.length < 3) return sendError(res, 400, "Title must be at least 3 characters.");
      if (postBody.length < 10) return sendError(res, 400, "Post body must be at least 10 characters.");
      db.prepare("UPDATE posts SET title = ?, body = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(title, postBody, postId);
      return sendJson(res, 200, { post: getPost(postId) });
    }

    if (postMatch && req.method === "DELETE") {
      const user = requireAuth(req, res);
      if (!user) return;
      const postId = Number(postMatch[1]);
      const post = db.prepare("SELECT * FROM posts WHERE id = ?").get(postId);
      if (!post) return sendError(res, 404, "Post not found.");
      if (post.user_id !== user.id) return sendError(res, 403, "Only the author can delete this post.");
      db.prepare("DELETE FROM posts WHERE id = ?").run(postId);
      return sendJson(res, 200, { ok: true });
    }

    const commentsMatch = url.pathname.match(/^\/api\/posts\/(\d+)\/comments$/);
    if (commentsMatch && req.method === "POST") {
      const user = requireAuth(req, res);
      if (!user) return;
      const postId = Number(commentsMatch[1]);
      if (!db.prepare("SELECT id FROM posts WHERE id = ?").get(postId)) return sendError(res, 404, "Post not found.");
      const body = await readJson(req);
      const commentBody = String(body.body || "").trim();
      if (commentBody.length < 2) return sendError(res, 400, "Comment must be at least 2 characters.");
      const result = db.prepare("INSERT INTO comments (post_id, user_id, body) VALUES (?, ?, ?)").run(postId, user.id, commentBody);
      const comment = db.prepare(`
        SELECT comments.*, users.id AS author_id, users.name AS author_name, users.email AS author_email
        FROM comments
        JOIN users ON users.id = comments.user_id
        WHERE comments.id = ?
      `).get(result.lastInsertRowid);
      return sendJson(res, 201, { comment: commentWithAuthor(comment) });
    }

    const commentMatch = url.pathname.match(/^\/api\/comments\/(\d+)$/);
    if (commentMatch && req.method === "DELETE") {
      const user = requireAuth(req, res);
      if (!user) return;
      const commentId = Number(commentMatch[1]);
      const comment = db.prepare("SELECT comments.*, posts.user_id AS post_author_id FROM comments JOIN posts ON posts.id = comments.post_id WHERE comments.id = ?").get(commentId);
      if (!comment) return sendError(res, 404, "Comment not found.");
      if (comment.user_id !== user.id && comment.post_author_id !== user.id) return sendError(res, 403, "Only the comment author or post author can delete this comment.");
      db.prepare("DELETE FROM comments WHERE id = ?").run(commentId);
      return sendJson(res, 200, { ok: true });
    }

    return sendError(res, 404, "API route not found.");
  } catch (error) {
    return sendError(res, error.status || 500, error.status ? error.message : "Something went wrong.");
  }
}

function serveStatic(req, res, url) {
  const requested = url.pathname === "/" ? "/index.html" : decodeURIComponent(url.pathname);
  const filePath = normalize(join(publicDir, requested));
  if (!filePath.startsWith(resolve(publicDir))) return sendError(res, 403, "Forbidden.");

  try {
    const file = readFileSync(filePath);
    res.writeHead(200, { "Content-Type": mimeTypes[extname(filePath)] || "application/octet-stream" });
    res.end(file);
  } catch {
    const index = readFileSync(join(publicDir, "index.html"));
    res.writeHead(200, { "Content-Type": mimeTypes[".html"] });
    res.end(index);
  }
}

createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname.startsWith("/api/")) {
    handleApi(req, res, url);
    return;
  }
  serveStatic(req, res, url);
}).listen(port, host, () => {
  console.log(`Blog platform running at http://${host}:${port}`);
});
