# Blog Platform with Comments

A self-contained full-stack blogging platform with:

- User registration, login, and token-based authentication
- Create, edit, and delete blog posts
- Comment creation and deletion
- RESTful API routes
- SQLite database persistence through Node's built-in SQLite module

## Run Locally

```bash
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000).

The database is created automatically at `data/blog.sqlite`.

## API Overview

| Method | Route | Description |
| --- | --- | --- |
| `POST` | `/api/auth/register` | Create a user account |
| `POST` | `/api/auth/login` | Sign in and receive a token |
| `GET` | `/api/auth/me` | Return the signed-in user |
| `GET` | `/api/posts` | List posts |
| `POST` | `/api/posts` | Create a post |
| `GET` | `/api/posts/:id` | Fetch a post with comments |
| `PUT` | `/api/posts/:id` | Edit an author's post |
| `DELETE` | `/api/posts/:id` | Delete an author's post |
| `POST` | `/api/posts/:id/comments` | Add a comment |
| `DELETE` | `/api/comments/:id` | Delete a comment |

Authenticated requests need:

```http
Authorization: Bearer <token>
```

## Verify

With the app running:

```bash
npm run smoke
```
