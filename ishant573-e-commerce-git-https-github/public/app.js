const state = {
  token: localStorage.getItem("blog_token") || "",
  user: JSON.parse(localStorage.getItem("blog_user") || "null"),
  mode: "login",
  editingPostId: null,
  posts: []
};

const elements = {
  authPanel: document.querySelector("#authPanel"),
  editorPanel: document.querySelector("#editorPanel"),
  session: document.querySelector("#session"),
  loginTab: document.querySelector("#loginTab"),
  registerTab: document.querySelector("#registerTab"),
  authForm: document.querySelector("#authForm"),
  nameField: document.querySelector("#nameField"),
  name: document.querySelector("#name"),
  email: document.querySelector("#email"),
  password: document.querySelector("#password"),
  authSubmit: document.querySelector("#authSubmit"),
  authMessage: document.querySelector("#authMessage"),
  postForm: document.querySelector("#postForm"),
  postTitle: document.querySelector("#postTitle"),
  postBody: document.querySelector("#postBody"),
  postSubmit: document.querySelector("#postSubmit"),
  postMessage: document.querySelector("#postMessage"),
  editorTitle: document.querySelector("#editorTitle"),
  cancelEdit: document.querySelector("#cancelEdit"),
  posts: document.querySelector("#posts"),
  postTemplate: document.querySelector("#postTemplate"),
  refreshPosts: document.querySelector("#refreshPosts")
};

async function api(path, options = {}) {
  const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const response = await fetch(path, { ...options, headers });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Request failed.");
  return data;
}

function setSession({ token, user }) {
  state.token = token;
  state.user = user;
  localStorage.setItem("blog_token", token);
  localStorage.setItem("blog_user", JSON.stringify(user));
  renderSession();
}

function clearSession() {
  state.token = "";
  state.user = null;
  localStorage.removeItem("blog_token");
  localStorage.removeItem("blog_user");
  renderSession();
  renderPosts();
}

function renderSession() {
  elements.session.innerHTML = "";
  elements.editorPanel.classList.toggle("hidden", !state.user);
  elements.authPanel.classList.toggle("hidden", Boolean(state.user));

  if (!state.user) {
    const badge = document.createElement("span");
    badge.textContent = "Guest";
    elements.session.append(badge);
    return;
  }

  const name = document.createElement("strong");
  name.textContent = state.user.name;
  const logout = document.createElement("button");
  logout.className = "ghost";
  logout.type = "button";
  logout.textContent = "Logout";
  logout.addEventListener("click", clearSession);
  elements.session.append(name, logout);
}

function setAuthMode(mode) {
  state.mode = mode;
  const isRegister = mode === "register";
  elements.loginTab.classList.toggle("active", !isRegister);
  elements.registerTab.classList.toggle("active", isRegister);
  elements.nameField.classList.toggle("hidden", !isRegister);
  elements.name.required = isRegister;
  elements.password.autocomplete = isRegister ? "new-password" : "current-password";
  elements.authSubmit.textContent = isRegister ? "Create Account" : "Login";
  elements.authMessage.textContent = "";
}

function resetPostForm() {
  state.editingPostId = null;
  elements.editorTitle.textContent = "Create Post";
  elements.postSubmit.textContent = "Publish";
  elements.cancelEdit.classList.add("hidden");
  elements.postForm.reset();
  elements.postMessage.textContent = "";
}

function formatDate(value) {
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

function renderPosts() {
  elements.posts.innerHTML = "";
  if (!state.posts.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = state.user ? "No posts yet. Start the first conversation." : "No posts yet. Log in or register to publish the first one.";
    elements.posts.append(empty);
    return;
  }

  state.posts.forEach((post) => {
    const node = elements.postTemplate.content.firstElementChild.cloneNode(true);
    node.querySelector(".post-meta").textContent = `${post.author.name} · ${formatDate(post.createdAt)}`;
    node.querySelector("h3").textContent = post.title;
    node.querySelector(".post-body").textContent = post.body;
    node.querySelector("h4").textContent = `${post.comments.length} ${post.comments.length === 1 ? "Comment" : "Comments"}`;

    const actions = node.querySelector(".post-actions");
    if (state.user?.id === post.author.id) {
      const edit = document.createElement("button");
      edit.className = "ghost";
      edit.type = "button";
      edit.textContent = "Edit";
      edit.addEventListener("click", () => {
        state.editingPostId = post.id;
        elements.editorTitle.textContent = "Edit Post";
        elements.postSubmit.textContent = "Save Changes";
        elements.cancelEdit.classList.remove("hidden");
        elements.postTitle.value = post.title;
        elements.postBody.value = post.body;
        elements.editorPanel.scrollIntoView({ behavior: "smooth", block: "start" });
      });

      const remove = document.createElement("button");
      remove.className = "danger";
      remove.type = "button";
      remove.textContent = "Delete";
      remove.addEventListener("click", () => deletePost(post.id));
      actions.append(edit, remove);
    }

    const commentList = node.querySelector(".comment-list");
    post.comments.forEach((comment) => {
      const item = document.createElement("div");
      item.className = "comment";
      const meta = document.createElement("div");
      meta.className = "comment-meta";
      meta.textContent = `${comment.author.name} · ${formatDate(comment.createdAt)}`;
      const text = document.createElement("p");
      text.textContent = comment.body;
      item.append(meta, text);

      if (state.user && (state.user.id === comment.author.id || state.user.id === post.author.id)) {
        const remove = document.createElement("button");
        remove.className = "danger";
        remove.type = "button";
        remove.textContent = "Delete";
        remove.addEventListener("click", () => deleteComment(comment.id));
        item.append(remove);
      }

      commentList.append(item);
    });

    const commentForm = node.querySelector(".comment-form");
    commentForm.classList.toggle("hidden", !state.user);
    commentForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const input = commentForm.elements.body;
      try {
        await api(`/api/posts/${post.id}/comments`, {
          method: "POST",
          body: JSON.stringify({ body: input.value })
        });
        input.value = "";
        await loadPosts();
      } catch (error) {
        alert(error.message);
      }
    });

    elements.posts.append(node);
  });
}

async function loadPosts() {
  const { posts } = await api("/api/posts");
  state.posts = await Promise.all(posts.map(async (post) => (await api(`/api/posts/${post.id}`)).post));
  renderPosts();
}

async function deletePost(id) {
  if (!confirm("Delete this post?")) return;
  await api(`/api/posts/${id}`, { method: "DELETE" });
  resetPostForm();
  await loadPosts();
}

async function deleteComment(id) {
  await api(`/api/comments/${id}`, { method: "DELETE" });
  await loadPosts();
}

elements.loginTab.addEventListener("click", () => setAuthMode("login"));
elements.registerTab.addEventListener("click", () => setAuthMode("register"));
elements.cancelEdit.addEventListener("click", resetPostForm);
elements.refreshPosts.addEventListener("click", loadPosts);

elements.authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  elements.authMessage.textContent = "";
  const endpoint = state.mode === "register" ? "/api/auth/register" : "/api/auth/login";
  const payload = {
    email: elements.email.value,
    password: elements.password.value
  };
  if (state.mode === "register") payload.name = elements.name.value;

  try {
    const session = await api(endpoint, { method: "POST", body: JSON.stringify(payload) });
    setSession(session);
    elements.authForm.reset();
    await loadPosts();
  } catch (error) {
    elements.authMessage.textContent = error.message;
  }
});

elements.postForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  elements.postMessage.textContent = "";
  const payload = {
    title: elements.postTitle.value,
    body: elements.postBody.value
  };

  try {
    if (state.editingPostId) {
      await api(`/api/posts/${state.editingPostId}`, { method: "PUT", body: JSON.stringify(payload) });
    } else {
      await api("/api/posts", { method: "POST", body: JSON.stringify(payload) });
    }
    resetPostForm();
    await loadPosts();
  } catch (error) {
    elements.postMessage.textContent = error.message;
  }
});

renderSession();
setAuthMode("login");
loadPosts().catch((error) => {
  elements.posts.innerHTML = `<div class="empty">${error.message}</div>`;
});
