
import base64
import binascii
import os
from io import BytesIO
from typing import Optional

import requests
from PIL import Image, ImageEnhance
from dotenv import load_dotenv

load_dotenv()

MODEL_ID = "@cf/black-forest-labs/flux-2-klein-4b"


def _improve_lighting(image_bytes: bytes) -> bytes:
    """Gently improve brightness, contrast and sharpness."""

    try:
        with Image.open(BytesIO(image_bytes)) as image:
            image = image.convert("RGB")

            image = ImageEnhance.Brightness(image).enhance(1.08)
            image = ImageEnhance.Contrast(image).enhance(1.06)
            image = ImageEnhance.Sharpness(image).enhance(1.10)

            output_buffer = BytesIO()
            image.save(output_buffer, format="PNG")

            return output_buffer.getvalue()

    except OSError as error:
        raise RuntimeError(
            "Could not process the generated image with Pillow."
        ) from error


def _request_image(prompt: str, input_image: Optional[bytes] = None) -> bytes:
    account_id = os.getenv("CLOUDFLARE_ACCOUNT_ID")
    api_token = os.getenv("CLOUDFLARE_API_TOKEN")

    if not account_id or not api_token:
        raise RuntimeError(
            "Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in the environment."
        )

    url = (
        f"https://api.cloudflare.com/client/v4/accounts/{account_id}"
        f"/ai/run/{MODEL_ID}"
    )
    headers = {"Authorization": f"Bearer {api_token}"}
    files = [("prompt", (None, prompt))]

    if input_image is not None:
        image_buffer = BytesIO()

        with Image.open(BytesIO(input_image)) as image:
            image.thumbnail((511, 511))

            if image.mode not in ("RGB", "RGBA"):
                image = image.convert(
                    "RGBA" if "transparency" in image.info else "RGB"
                )

            image.save(image_buffer, format="PNG")

        files.append(
            (
                "input_image_0",
                ("input_image.png", image_buffer.getvalue(), "image/png"),
            )
        )

    try:
        response = requests.post(
            url,
            headers=headers,
            files=files,
            timeout=120,
        )
        response.raise_for_status()

    except requests.HTTPError as error:
        details = error.response.text if error.response is not None else str(error)
        raise RuntimeError(
            f"Cloudflare Workers AI returned an HTTP error: {details}"
        ) from error

    except requests.RequestException as error:
        raise RuntimeError(
            f"Could not connect to Cloudflare Workers AI: {error}"
        ) from error

    try:
        data = response.json()

    except ValueError as error:
        raise RuntimeError(
            "Cloudflare Workers AI returned invalid JSON."
        ) from error

    if not isinstance(data, dict):
        raise RuntimeError(
            "Cloudflare Workers AI returned an unexpected response."
        )

    if not data.get("success"):
        errors = data.get("errors") or data.get("messages") or "Unknown API error"
        raise RuntimeError(
            f"Cloudflare Workers AI request failed: {errors}"
        )

    result = data.get("result")
    image_base64 = result.get("image") if isinstance(result, dict) else None

    if not isinstance(image_base64, str):
        raise RuntimeError(
            "Cloudflare Workers AI response did not contain an image."
        )

    try:
        return base64.b64decode(image_base64, validate=True)

    except (binascii.Error, ValueError) as error:
        raise RuntimeError(
            "Cloudflare Workers AI returned invalid Base64 image data."
        ) from error


def generate_image(prompt: str) -> bytes:
    """Generate an image from a text prompt."""
    return _request_image(prompt)


def edit_image(image_bytes: bytes, prompt: str) -> bytes:
    """Edit an image and gently improve the final result."""
    generated_image = _request_image(prompt, input_image=image_bytes)

    return _improve_lighting(generated_image)
