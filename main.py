
from pathlib import Path, PureWindowsPath
import os
import shutil
import secrets
import mimetypes

from fastapi import (
    FastAPI,
    Request,
    Form,
    UploadFile,
    File,
    HTTPException
)

from fastapi.responses import (
    HTMLResponse,
    RedirectResponse,
    FileResponse
)

from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from starlette.middleware.sessions import SessionMiddleware


# ==========================================
# APPLICATION
# ==========================================

app = FastAPI(title="MyCloud Personal Storage")

BASE_DIR = Path(__file__).resolve().parent

app.mount(
    "/static",
    StaticFiles(directory=BASE_DIR / "static"),
    name="static"
)

templates = Jinja2Templates(
    directory=BASE_DIR / "templates"
)


# ==========================================
# SESSION CONFIGURATION
# ==========================================

app.add_middleware(
    SessionMiddleware,
    secret_key=os.environ.get(
        "MYCLOUD_SECRET",
        "CHANGE-THIS-TO-A-LONG-RANDOM-SECRET"
    ),
    same_site="lax",
    https_only=False
)


# ==========================================
# STORAGE CONFIGURATION
# ==========================================

STORAGE_PATH = Path("E:/MyCloudData")
print("MyCloud storage location:", STORAGE_PATH.resolve())
FOLDERS = [
    "Files",
    "Photos",
    "Videos",
    "Documents",
    "Other"
]

STORAGE_PATH.mkdir(parents=True, exist_ok=True)

for folder in FOLDERS:
    (STORAGE_PATH / folder).mkdir(
        parents=True,
        exist_ok=True
    )


# ==========================================
# LOGIN CONFIGURATION
# ==========================================

USERNAME = os.environ.get("MYCLOUD_USERNAME", "admin")
PASSWORD = os.environ.get("MYCLOUD_PASSWORD", "MyCloud@123")


def is_logged_in(request: Request):
    return request.session.get("user") == USERNAME


def require_login(request: Request):
    if not is_logged_in(request):
        raise HTTPException(
            status_code=401,
            detail="Please login first"
        )


# ==========================================
# SAFE PATH VALIDATION
# ==========================================

def safe_name(name: str):

    name = name.strip()

    if (
        not name
        or name in (".", "..")
        or "/" in name
        or "\\" in name
        or ":" in name
        or "\x00" in name
    ):
        raise HTTPException(
            status_code=400,
            detail="Invalid name"
        )

    return name


def get_safe_path(relative_path: str):

    if not relative_path:
        raise HTTPException(
            status_code=400,
            detail="Invalid path"
        )

    relative_path = relative_path.replace("\\", "/")

    parts = relative_path.split("/")

    if any(part in ("", ".", "..") for part in parts):
        raise HTTPException(
            status_code=400,
            detail="Invalid path"
        )

    target = (STORAGE_PATH / relative_path).resolve()

    try:
        target.relative_to(STORAGE_PATH.resolve())

    except ValueError:
        raise HTTPException(
            status_code=403,
            detail="Access denied"
        )

    return target


# ==========================================
# FILE CATEGORY
# ==========================================

def get_file_category(filename: str):

    extension = Path(filename).suffix.lower()

    photos = [
        ".jpg", ".jpeg", ".png",
        ".gif", ".webp", ".bmp"
    ]

    videos = [
        ".mp4", ".mkv", ".mov",
        ".avi", ".webm"
    ]

    documents = [
        ".pdf", ".doc", ".docx",
        ".txt", ".xlsx", ".xls",
        ".ppt", ".pptx", ".csv"
    ]

    if extension in photos:
        return "Photos"

    elif extension in videos:
        return "Videos"

    elif extension in documents:
        return "Documents"

    return "Files"


# ==========================================
# LOGIN PAGE
# ==========================================

@app.get("/", response_class=HTMLResponse)
async def login_page(request: Request):

    if is_logged_in(request):
        return RedirectResponse(
            "/dashboard",
            status_code=303
        )

    return templates.TemplateResponse(
        request=request,
        name="login.html",
        context={"error": ""}
    )


# ==========================================
# LOGIN
# ==========================================

@app.post("/login")
async def login(
    request: Request,
    username: str = Form(...),
    password: str = Form(...)
):

    valid_user = secrets.compare_digest(
        username,
        USERNAME
    )

    valid_password = secrets.compare_digest(
        password,
        PASSWORD
    )

    if valid_user and valid_password:

        request.session.clear()
        request.session["user"] = USERNAME

        return RedirectResponse(
            "/dashboard",
            status_code=303
        )

    return templates.TemplateResponse(
        request=request,
        name="login.html",
        context={"error": "Invalid username or password"},
        status_code=401
    )


# ==========================================
# DASHBOARD
# ==========================================

@app.get("/dashboard", response_class=HTMLResponse)
async def dashboard(request: Request):

    if not is_logged_in(request):
        return RedirectResponse(
            "/",
            status_code=303
        )

    return templates.TemplateResponse(
        request=request,
        name="dashboard.html",
        context={"username": USERNAME}
    )


# ==========================================
# LOGOUT
# ==========================================

@app.get("/logout")
async def logout(request: Request):

    request.session.clear()

    return RedirectResponse(
        "/",
        status_code=303
    )


# ==========================================
# UPLOAD FILE
# KEEP ORIGINAL FILENAME
# ==========================================

@app.post("/upload")
async def upload_file(
    request: Request,
    file: UploadFile = File(...),
    target_folder: str = Form("")
):

    require_login(request)

    if not file.filename:
        raise HTTPException(
            status_code=400,
            detail="No filename provided"
        )

    filename = PureWindowsPath(file.filename).name

    filename = safe_name(filename)

    if target_folder == "__ROOT__":
        destination_folder = STORAGE_PATH

    else:
        destination_folder = get_safe_path(target_folder)

    if not destination_folder.is_dir():
        raise HTTPException(
            status_code=404,
            detail="Folder not found"
        )

    destination_folder.mkdir(
        parents=True,
        exist_ok=True
    )

    destination = destination_folder / filename

    if destination.exists():
        raise HTTPException(
            status_code=409,
            detail="A file with this name already exists"
        )

    try:

        with destination.open("xb") as output:
            shutil.copyfileobj(
                file.file,
                output
            )

    except Exception:

        if destination.exists():
            destination.unlink()

        raise

    finally:
        await file.close()

    return {
        "message": "File uploaded successfully",
        "filename": filename,
        "path": destination.relative_to(
            STORAGE_PATH
        ).as_posix()
    }


# ==========================================
# LIST FILES AND FOLDERS
# ==========================================

@app.get("/files")
async def get_files(
    request: Request,
    path: str = ""
):

    require_login(request)

    current_folder = (
        STORAGE_PATH
        if not path
        else get_safe_path(path)
    )

    if not current_folder.is_dir():
        raise HTTPException(
            status_code=404,
            detail="Folder not found"
        )

    result = []

    for item in sorted(
        current_folder.iterdir(),
        key=lambda x: (x.is_file(), x.name.lower())
    ):

        relative_path = item.relative_to(
            STORAGE_PATH
        ).as_posix()

        if item.is_dir():

            result.append({
                "name": item.name,
                "path": relative_path,
                "type": "folder"
            })

        elif item.is_file():

            result.append({
                "name": item.name,
                "path": relative_path,
                "type": "file",
                "size": round(
                    item.stat().st_size / 1024,
                    2
                ),
                "extension": item.suffix.lower()
            })

    return {
        "current_path": path,
        "items": result
    }


# ==========================================
# CREATE FOLDER
# ==========================================

@app.post("/create-folder")
async def create_folder(
    request: Request,
    folder_name: str = Form(...),
    parent_path: str = Form("")
):

    require_login(request)

    folder_name = safe_name(folder_name)

    parent = (
        STORAGE_PATH
        if not parent_path
        else get_safe_path(parent_path)
    )

    if not parent.is_dir():
        raise HTTPException(
            status_code=404,
            detail="Parent folder not found"
        )

    new_folder = parent / folder_name

    if new_folder.exists():
        raise HTTPException(
            status_code=409,
            detail="Folder already exists"
        )

    new_folder.mkdir()

    return {
        "message": "Folder created successfully"
    }


# ==========================================
# RENAME FILE OR FOLDER
# ==========================================

@app.post("/rename")
async def rename_item(
    request: Request,
    old_path: str = Form(...),
    new_name: str = Form(...)
):

    require_login(request)

    new_name = safe_name(new_name)

    old_item = get_safe_path(old_path)

    if not old_item.exists():
        raise HTTPException(
            status_code=404,
            detail="Item not found"
        )

    new_item = old_item.with_name(new_name)

    if new_item.exists():
        raise HTTPException(
            status_code=409,
            detail="Name already exists"
        )

    old_item.rename(new_item)

    return {
        "message": "Renamed successfully"
    }


# ==========================================
# DELETE FILE
# ==========================================

@app.post("/delete")
async def delete_file(
    request: Request,
    path: str = Form(...)
):

    require_login(request)

    target = get_safe_path(path)

    if not target.is_file():
        raise HTTPException(
            status_code=404,
            detail="File not found"
        )

    target.unlink()

    return {
        "message": "File deleted successfully"
    }


# ==========================================
# VIEW FILE
# ==========================================

@app.get("/view")
async def view_file(
    request: Request,
    path: str
):

    require_login(request)

    target = get_safe_path(path)

    if not target.is_file():
        raise HTTPException(
            status_code=404,
            detail="File not found"
        )

    media_type = (
        mimetypes.guess_type(target.name)[0]
        or "application/octet-stream"
    )

    return FileResponse(
        path=target,
        media_type=media_type,
        headers={
            "Content-Disposition": "inline"
        }
    )


# ==========================================
# DOWNLOAD FILE
# ==========================================

@app.get("/download")
async def download_file(
    request: Request,
    path: str
):

    require_login(request)

    target = get_safe_path(path)

    if not target.is_file():
        raise HTTPException(
            status_code=404,
            detail="File not found"
        )

    return FileResponse(
        path=target,
        filename=target.name,
        media_type="application/octet-stream"
    )


# ==========================================
# STORAGE INFORMATION
# ==========================================

@app.get("/storage-info")
async def storage_info(request: Request):

    require_login(request)

    disk = shutil.disk_usage(STORAGE_PATH)

    total_size = 0

    for item in STORAGE_PATH.rglob("*"):

        if item.is_file():
            total_size += item.stat().st_size

    return {
        "total_gb": round(
            disk.total / (1024 ** 3), 2
        ),

        "used_mb": round(
            total_size / (1024 ** 2), 2
        ),

        "free_gb": round(
            disk.free / (1024 ** 3), 2
        )
    }
