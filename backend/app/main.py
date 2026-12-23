
import os

from fastapi import FastAPI, File, Form, HTTPException, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from .cloudflare_service import edit_image, generate_image

app = FastAPI()

frontend_url = os.getenv("FRONTEND_URL", "")

allowed_origins = ["http://localhost:5173"]

if frontend_url:
    allowed_origins.append(frontend_url)

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
def read_root() -> dict[str, str]:
    return {"message": "AI Image Studio backend is running"}


@app.get("/health")
def read_health() -> dict[str, str]:
    return {"status": "healthy"}


@app.post("/generate")
def generate_image_endpoint(prompt: str = Form(...)) -> Response:
    try:
        image_bytes = generate_image(prompt)
    except RuntimeError as error:
        raise HTTPException(status_code=502, detail=str(error)) from error

    return Response(content=image_bytes, media_type="image/png")


@app.post("/edit")
def edit_image_endpoint(
    image: UploadFile = File(...),
    prompt: str = Form(...),
) -> Response:
    try:
        image_bytes = image.file.read()
        edited_image = edit_image(image_bytes, prompt)
    except OSError as error:
        raise HTTPException(
            status_code=400,
            detail="The uploaded file is not a valid or readable image.",
        ) from error
    except RuntimeError as error:
        raise HTTPException(status_code=502, detail=str(error)) from error

    return Response(content=edited_image, media_type="image/png")
