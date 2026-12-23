# AI Image Studio

AI Image Studio is a web project for uploading images, entering prompts, generating or editing images, previewing results, and downloading them.

## Project structure

- `frontend/` - React application powered by Vite.
- `backend/` - FastAPI backend and image-processing dependencies.
- `backend/uploads/` - Uploaded images.
- `backend/outputs/` - Generated or edited images.

The planned image-processing stack uses Pillow, and AI generation and editing will be handled by a local ComfyUI setup. No packages or AI models are included yet.

## Backend

The initial FastAPI application is in `backend/app/main.py`. Once the backend dependencies are installed, run the app from the project root with:

```bash
uvicorn backend.app.main:app --reload
```

The `GET /` endpoint returns a message confirming that the backend is running.
