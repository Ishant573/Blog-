const baseUrl = `http://${process.env.HOST || "127.0.0.1"}:${process.env.PORT || 3000}`;
const stamp = Date.now();

async function request(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) }
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : {};
  if (!response.ok) throw new Error(`${options.method || "GET"} ${path}: ${data.error}`);
  return data;
}

const session = await request("/api/auth/register", {
  method: "POST",
  body: JSON.stringify({
    name: "Smoke Tester",
    email: `smoke-${stamp}@example.com`,
    password: "password123"
  })
});

const auth = { Authorization: `Bearer ${session.token}` };
const created = await request("/api/posts", {
  method: "POST",
  headers: auth,
  body: JSON.stringify({
    title: "Smoke test post",
    body: "This post proves authentication, post creation, and persistence work."
  })
});

await request(`/api/posts/${created.post.id}/comments`, {
  method: "POST",
  headers: auth,
  body: JSON.stringify({ body: "First comment from the smoke test." })
});

const fetched = await request(`/api/posts/${created.post.id}`);
if (fetched.post.comments.length !== 1) throw new Error("Expected one comment.");

await request(`/api/posts/${created.post.id}`, { method: "DELETE", headers: auth });
console.log("Smoke test passed.");
