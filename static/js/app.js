let currentPath = "";
let currentView = "home";
let cachedItems = [];

async function apiRequest(url, options = {}) {
  const response = await fetch(url, options);
  let data = {};
  try { data = await response.json(); } catch {}
  if (response.status === 401) { window.location.href = "/"; throw new Error("Session expired"); }
  if (!response.ok) throw new Error(data.detail || "Request failed");
  return data;
}

function getFileIcon(extension) {
  if ([".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp"].includes(extension)) return "🖼️";
  if ([".mp4", ".mkv", ".mov", ".avi", ".webm"].includes(extension)) return "🎬";
  if (extension === ".pdf") return "📕";
  if ([".doc", ".docx"].includes(extension)) return "📝";
  if ([".xls", ".xlsx", ".csv"].includes(extension)) return "📊";
  if ([".zip", ".rar", ".7z"].includes(extension)) return "🗜️";
  return "📄";
}

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem("mycloud-theme-v2", theme);
  document.querySelector('meta[name="theme-color"]').content = theme === "dark" ? "#131314" : "#f5f7fb";
  const button = document.getElementById("themeToggle");
  button.textContent = theme === "dark" ? "☀" : "☾";
  button.title = theme === "dark" ? "Switch to light mode" : "Switch to dark mode";
}
setTheme(localStorage.getItem("mycloud-theme-v2") === "light" ? "light" : "dark");
document.getElementById("themeToggle").addEventListener("click", () => {
  setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
});

const sidebar = document.getElementById("sidebar");
const overlay = document.getElementById("sidebarOverlay");
function closeSidebar() { sidebar.classList.remove("open"); overlay.classList.remove("show"); }
document.getElementById("menuToggle").addEventListener("click", () => {
  if (window.innerWidth > 900) document.querySelector(".app-shell").classList.toggle("collapsed");
  else { sidebar.classList.toggle("open"); overlay.classList.toggle("show"); }
});
overlay.addEventListener("click", closeSidebar);

function showView(view) {
  currentView = view;
  document.querySelectorAll(".nav-item").forEach(btn => btn.classList.toggle("active", btn.dataset.view === view));
  document.getElementById("homeView").classList.toggle("hidden", view !== "home");
  document.getElementById("driveView").classList.toggle("hidden", !["drive", "home"].includes(view));
  document.getElementById("storageView").classList.toggle("hidden", view !== "storage");
  document.getElementById("placeholderView").classList.toggle("hidden", !["recent", "starred", "trash"].includes(view));
  const titles = {
    home: ["Welcome to MyCloud", "Your files, organized in one place."],
    drive: ["My Drive", "Browse and manage your folders and files."],
    recent: ["Recent", "Recent file activity will be available in a future update."],
    starred: ["Starred", "Star important files for quick access. Starred files are coming soon."],
    trash: ["Trash", "Deleted-file recovery will be available in a future update."],
    storage: ["Storage", "Review your personal cloud storage usage."]
  };
  document.getElementById("pageTitle").textContent = titles[view][0];
  document.getElementById("pageSubtitle").textContent = titles[view][1];
  if (["recent", "starred", "trash"].includes(view)) {
    document.getElementById("placeholderTitle").textContent = titles[view][0];
    document.getElementById("placeholderText").textContent = titles[view][1];
  }
  closeSidebar();
  closeNewMenu();
  if (view === "drive" || view === "home") loadFiles();
  if (view === "storage") loadStorageInfo();
}
document.querySelectorAll(".nav-item").forEach(btn => btn.addEventListener("click", () => showView(btn.dataset.view)));
document.getElementById("refreshBtn").addEventListener("click", async () => {
  await loadFiles(); await loadStorageInfo();
});

// New (+) menu: create a folder or upload directly into the current folder.
const newMenu = document.getElementById("newMenu");
function closeNewMenu() {
  newMenu.classList.add("hidden");
  document.getElementById("newButton").setAttribute("aria-expanded", "false");
}
document.getElementById("newButton").addEventListener("click", () => {
  const opening = newMenu.classList.contains("hidden");
  newMenu.classList.toggle("hidden");
  document.getElementById("newButton").setAttribute("aria-expanded", String(opening));
});
document.addEventListener("click", event => {
  if (!event.target.closest(".new-menu-wrap")) closeNewMenu();
});
document.getElementById("newFolderAction").addEventListener("click", async () => {
  closeNewMenu();
  const name = await askName("New folder");
  if (name) await createFolder(name);
});
const quickFileInput = document.getElementById("quickFileInput");
document.getElementById("newUploadAction").addEventListener("click", () => {
  closeNewMenu(); quickFileInput.click();
});
document.getElementById("folderUploadBtn").addEventListener("click", () => quickFileInput.click());
quickFileInput.addEventListener("change", async () => {
  if (!quickFileInput.files.length) return;
  await uploadFiles(quickFileInput.files);
  quickFileInput.value = "";
});

const uploads = [];
let uploading = false;
const uploadPanel = document.getElementById("uploadPanel");
const isPending = entry => entry.state === "waiting" || entry.state === "uploading";

function uploadFiles(files) {
  const list = document.getElementById("uploadList");
  if (!uploads.some(isPending)) { uploads.length = 0; list.replaceChildren(); }
  for (const file of Array.from(files)) {
    const entry = {file, folder: currentPath || "__ROOT__", state: "waiting", progress: 0};
    const row = document.createElement("li"), icon = document.createElement("span"), info = document.createElement("div");
    const name = document.createElement("span");
    icon.textContent = getFileIcon(file.name.slice(file.name.lastIndexOf(".")).toLowerCase());
    name.textContent = name.title = file.name;
    entry.note = document.createElement("small");
    entry.ring = document.createElement("button");
    entry.ring.type = "button";
    entry.ring.addEventListener("click", () => { cancelUpload(entry); paintUploads(); });
    info.append(name, entry.note);
    row.append(icon, info, entry.ring);
    list.appendChild(row);
    uploads.push(entry);
  }
  uploadPanel.classList.remove("hidden", "min");
  paintUploads();
  if (!uploading) runQueue();
}

// XMLHttpRequest reports upload progress, which fetch does not.
function send(entry) {
  return new Promise((resolve, reject) => {
    const xhr = entry.xhr = new XMLHttpRequest();
    const form = new FormData();
    form.append("file", entry.file);
    form.append("target_folder", entry.folder);
    xhr.open("POST", "/upload");
    xhr.upload.onprogress = event => {
      if (event.lengthComputable) { entry.progress = event.loaded / event.total; paintUploads(); }
    };
    xhr.onload = () => {
      if (xhr.status === 401) { window.location.href = "/"; return; }
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let detail;
      try { detail = JSON.parse(xhr.responseText).detail; } catch {}
      reject(new Error(typeof detail === "string" ? detail : `Upload failed (error ${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error("Network error. Try again."));
    xhr.onabort = () => reject(new Error("Cancelled"));
    xhr.send(form);
  });
}

async function runQueue() {
  uploading = true;
  let entry;
  while ((entry = uploads.find(item => item.state === "waiting"))) {
    entry.state = "uploading"; paintUploads();
    try { await send(entry); entry.state = "done"; }
    catch (error) {
      if (entry.state !== "cancelled") { entry.state = "failed"; entry.error = error.message; }
    }
    paintUploads();
  }
  uploading = false;
  await loadFiles(); await loadStorageInfo();
}

function cancelUpload(entry) {
  if (!isPending(entry)) return;
  entry.state = "cancelled";
  entry.xhr?.abort();
}

function paintUploads() {
  const count = state => uploads.filter(entry => entry.state === state).length;
  const items = n => `${n} item${n === 1 ? "" : "s"}`;
  const left = uploads.filter(isPending).length, done = count("done"), failed = count("failed");
  document.getElementById("uploadTitle").textContent = left ? `Uploading ${items(left)}`
    : failed ? `${items(done)} uploaded, ${failed} failed`
    : done ? `${items(done)} uploaded` : "Upload cancelled";
  document.getElementById("uploadBar").classList.toggle("hidden", !left);
  const active = uploads.filter(entry => isPending(entry) || entry.state === "done");
  const total = active.reduce((sum, entry) => sum + entry.file.size, 0) || 1;
  const sent = active.reduce((sum, entry) => sum + entry.file.size * (entry.state === "done" ? 1 : entry.progress), 0);
  const percent = Math.floor(sent / total * 100);
  document.getElementById("uploadStatusText").textContent =
    !sent ? "Starting upload..." : percent >= 100 ? "Finishing upload..." : `${percent}% uploaded`;
  uploads.forEach(entry => {
    entry.ring.className = `ring ${entry.state}`;
    entry.ring.style.setProperty("--p", entry.progress * 100);
    entry.ring.disabled = !isPending(entry);
    entry.ring.setAttribute("aria-label", isPending(entry) ? `Cancel ${entry.file.name}` : `${entry.file.name}: ${entry.state}`);
    entry.note.textContent = entry.state === "failed" ? entry.error : entry.state === "cancelled" ? "Cancelled" : "";
  });
}

function cancelAll() { uploads.forEach(cancelUpload); paintUploads(); }
document.getElementById("uploadCancel").addEventListener("click", cancelAll);
document.getElementById("uploadClose").addEventListener("click", () => {
  if (uploads.some(isPending)) {
    if (!confirm("Cancel the remaining uploads?")) return;
    cancelAll();
  }
  uploadPanel.classList.add("hidden");
});
document.getElementById("uploadCollapse").addEventListener("click", event => {
  const minimized = uploadPanel.classList.toggle("min");
  event.currentTarget.setAttribute("aria-expanded", String(!minimized));
});
window.addEventListener("beforeunload", event => { if (uploading) event.preventDefault(); });

function buildBreadcrumb(element, path, onNavigate) {
  element.replaceChildren();
  const root = document.createElement("button");
  root.type = "button"; root.textContent = "⌂ MyCloud";
  root.addEventListener("click", () => onNavigate(""));
  element.appendChild(root);
  if (!path) return;
  let accumulated = "";
  path.split("/").forEach(part => {
    accumulated += (accumulated ? "/" : "") + part;
    const sep = document.createElement("span"); sep.textContent = "/";
    const button = document.createElement("button");
    button.type = "button"; button.textContent = part;
    const destination = accumulated;
    button.addEventListener("click", () => onNavigate(destination));
    element.append(sep, button);
  });
}

async function createFolder(name) {
  const formData = new FormData();
  formData.append("folder_name", name);
  formData.append("parent_path", currentPath);
  try {
    const data = await apiRequest("/create-folder", {method: "POST", body: formData});
    document.getElementById("quickActionStatus").textContent = data.message || "Folder created.";
    await loadFiles();
  } catch (error) { toast(error.message); }
}

function actionButton(label, className, handler) {
  const button = document.createElement("button");
  button.type = "button"; button.textContent = label; button.className = `menu-action ${className}`;
  button.addEventListener("click", handler);
  return button;
}
async function renameItem(item) {
  const newName = await askName("Rename", item.name);
  if (!newName || newName === item.name) return;
  const formData = new FormData();
  formData.append("old_path", item.path); formData.append("new_name", newName.trim());
  try {
    const data = await apiRequest("/rename", {method: "POST", body: formData});
    toast(data.message); await loadFiles(); await loadStorageInfo();
  } catch (error) { toast(error.message); }
}
async function deleteItem(item) {
  if (!confirm(item.type === "folder" ? `Delete the folder "${item.name}" and everything inside it?` : `Delete ${item.name}?`)) return;
  const formData = new FormData(); formData.append("path", item.path);
  try {
    const data = await apiRequest("/delete", {method: "POST", body: formData});
    toast(data.message); await loadFiles(); await loadStorageInfo();
  } catch (error) { toast(error.message); }
}
function renderFileCard(item) {
  const card = document.createElement("article");
  card.className = `drive-item ${item.type === "folder" ? "drive-folder" : "drive-file"}`;
  const top = document.createElement("div"); top.className = "item-topline";
  const preview = document.createElement("div");
  preview.className = "item-preview";
  preview.textContent = item.type === "folder" ? "📁" : getFileIcon(item.extension);
  const menuWrap = document.createElement("div"); menuWrap.className = "item-menu-wrap";
  const menuButton = document.createElement("button");
  menuButton.type = "button"; menuButton.className = "item-menu-button";
  menuButton.textContent = "⋮"; menuButton.title = "More actions";
  const menu = document.createElement("div"); menu.className = "item-menu hidden";
  menuButton.addEventListener("click", event => {
    event.stopPropagation();
    document.querySelectorAll(".item-menu").forEach(other => { if (other !== menu) other.classList.add("hidden"); });
    menu.classList.toggle("hidden");
  });
  menuWrap.append(menuButton, menu);
  top.append(preview, menuWrap);

  const name = document.createElement("strong");
  name.className = "item-name"; name.textContent = item.name; name.title = item.name;
  const meta = document.createElement("small");
  meta.textContent = item.type === "folder" ? "Folder" : `${item.size} KB`;

  if (item.type === "folder") {
    const open = () => { document.getElementById("driveSearch").value = ""; history.pushState({path: item.path}, ""); currentPath = item.path; showView("drive"); };
    preview.addEventListener("click", open); name.addEventListener("click", open);
    menu.appendChild(actionButton("Rename", "", () => renameItem(item)));
    menu.appendChild(actionButton("Delete", "danger", () => deleteItem(item)));
  } else {
    preview.addEventListener("click", () => openViewer(item)); name.addEventListener("click", () => openViewer(item));
    menu.appendChild(actionButton("View", "", () => openViewer(item)));
    const download = document.createElement("a");
    download.textContent = "Download"; download.className = "menu-action";
    download.href = `/download?${new URLSearchParams({path:item.path})}`;
    menu.appendChild(download);
    menu.appendChild(actionButton("Rename", "", () => renameItem(item)));
    menu.appendChild(actionButton("Delete", "danger", () => deleteItem(item)));
  }
  if (document.getElementById("driveSearch").value.trim()) meta.textContent += `, in ${item.path.split("/").slice(0, -1).join("/") || "MyCloud"}`;
  card.append(top, name, meta);
  return card;
}

async function loadFiles() {
  const fileList = document.getElementById("fileList");
  fileList.classList.add("busy");
  if (!fileList.querySelector(".drive-item")) fileList.textContent = "Loading files...";
  try {
    const data = await apiRequest(`/files?${new URLSearchParams({path: currentPath})}`);
    cachedItems = data.items;
    allItems = null;
    buildBreadcrumb(document.getElementById("breadcrumb"), currentPath, path => { history.pushState({path}, ""); currentPath = path; loadFiles(); });
    document.getElementById("totalFiles").textContent = data.items.filter(item => item.type === "file").length;
    renderItems();
  } catch (error) { fileList.textContent = error.message; }
  finally { fileList.classList.remove("busy"); }
}
const TYPES = {
  image: [".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp"],
  video: [".mp4", ".webm", ".mov", ".mkv", ".avi"],
  doc: [".pdf", ".doc", ".docx", ".xls", ".xlsx", ".csv", ".txt", ".ppt", ".pptx"],
  zip: [".zip", ".rar", ".7z"]
};
let typeFilter = "all", allItems = null, searchRun = 0, shownFiles = [], viewIndex = 0;

// Walks every folder once, so search covers the whole drive.
async function crawl() {
  const found = [], queue = [""];
  while (queue.length && found.length < 5000) {
    const data = await apiRequest(`/files?${new URLSearchParams({path: queue.shift()})}`);
    for (const item of data.items) {
      found.push(item);
      if (item.type === "folder") queue.push(item.path);
    }
  }
  return found;
}

async function renderItems() {
  const run = ++searchRun;
  const fileList = document.getElementById("fileList");
  const term = document.getElementById("driveSearch").value.trim().toLowerCase();
  document.getElementById("clearSearch").hidden = !term;
  let pool = cachedItems;
  if (term) {
    fileList.textContent = "Searching all folders...";
    try { pool = await (allItems ||= crawl()); }
    catch (error) { allItems = null; fileList.textContent = error.message; return; }
  }
  if (run !== searchRun) return;
  const items = pool.filter(item => item.name.toLowerCase().includes(term) &&
    (typeFilter === "all" || (item.type === "file" && TYPES[typeFilter].includes(item.extension.toLowerCase()))));
  shownFiles = items.filter(item => item.type === "file");
  fileList.replaceChildren();
  if (!items.length) {
    const empty = document.createElement("p"); empty.className = "empty-state";
    empty.textContent = term || typeFilter !== "all" ? "No matching files or folders." : "This folder is empty. Drop files here or select + New.";
    fileList.appendChild(empty); return;
  }
  items.forEach(item => fileList.appendChild(renderFileCard(item)));
}
document.getElementById("driveSearch").addEventListener("input", () => {
  if (currentView === "home") showView("drive");
  if (currentView === "drive") renderItems();
});
document.getElementById("clearSearch").addEventListener("click", () => {
  document.getElementById("driveSearch").value = ""; renderItems(); document.getElementById("driveSearch").focus();
});
document.addEventListener("click", event => {
  if (!event.target.closest(".item-menu-wrap")) document.querySelectorAll(".item-menu").forEach(menu => menu.classList.add("hidden"));
});

async function loadStorageInfo() {
  try {
    const data = await apiRequest("/storage-info");
    document.getElementById("cloudUsed").textContent = `${data.used_mb} MB`;
    document.getElementById("freeSpace").textContent = `${data.free_gb} GB`;
    document.getElementById("sidebarUsed").textContent = `${data.used_mb} MB`;
    document.getElementById("sidebarFree").textContent = `${data.free_gb} GB available`;
    const total = Number(data.total_gb) || 0, free = Number(data.free_gb) || 0;
    const percent = total ? Math.min(100, Math.max(0, ((total - free) / total) * 100)) : 0;
    document.getElementById("storageMeterFill").style.width = `${percent}%`;
    document.getElementById("storageMeterLarge").style.width = `${percent}%`;
    document.getElementById("storageSummary").textContent = `${data.used_mb} MB used · ${data.free_gb} GB available`;
    document.getElementById("storageDetailText").textContent = `Total drive capacity reported: ${data.total_gb} GB.`;
  } catch (error) { console.error(error); }
}

document.querySelectorAll("#typeChips button").forEach(chip => chip.addEventListener("click", () => {
  typeFilter = chip.dataset.type;
  document.querySelectorAll("#typeChips button").forEach(c => c.classList.toggle("on", c === chip));
  renderItems();
}));

function askName(title, value = "") {
  const dialog = document.getElementById("nameDialog"), input = dialog.querySelector("input");
  dialog.querySelector("h2").textContent = title;
  input.value = value; dialog.returnValue = "";
  dialog.showModal(); input.select();
  return new Promise(resolve => dialog.addEventListener("close",
    () => resolve(dialog.returnValue === "ok" ? input.value.trim() : ""), {once: true}));
}
document.getElementById("folderNewBtn").addEventListener("click", () => document.getElementById("newFolderAction").click());

const viewer = document.getElementById("viewer"), viewerBody = document.getElementById("viewerBody");
const PREVIEW = {
  img: TYPES.image, video: [".mp4", ".webm", ".mov"], audio: [".mp3", ".wav", ".ogg", ".m4a"],
  iframe: [".pdf"], pre: [".txt", ".md", ".csv", ".log", ".json"]
};
async function openViewer(item) {
  viewIndex = shownFiles.indexOf(item);
  const query = new URLSearchParams({path: item.path});
  let tag = Object.keys(PREVIEW).find(key => PREVIEW[key].includes(item.extension.toLowerCase()));
  if (tag === "iframe" && navigator.pdfViewerEnabled === false) tag = null;
  document.getElementById("viewerName").textContent = item.name;
  document.getElementById("viewerDownload").href = `/download?${query}`;
  const element = document.createElement(tag || "p");
  viewerBody.replaceChildren(element);
  if (!viewer.open) viewer.showModal();
  if (!tag) element.textContent = "No preview for this file on this device. Select Download to open it.";
  else if (tag === "pre") {
    const response = await fetch(`/view?${query}`);
    element.textContent = response.ok ? (await response.text()).slice(0, 200000) : "Couldn't load this file.";
  } else {
    element.src = `/view?${query}`;
    if (tag === "video" || tag === "audio") element.controls = true;
  }
}
function step(by) {
  if (shownFiles.length) openViewer(shownFiles[(viewIndex + by + shownFiles.length) % shownFiles.length]);
}
document.getElementById("prevFile").addEventListener("click", () => step(-1));
document.getElementById("nextFile").addEventListener("click", () => step(1));
viewer.addEventListener("close", () => viewerBody.replaceChildren());

const dropArea = document.querySelector(".main-area");
["dragover", "drop"].forEach(type => dropArea.addEventListener(type, event => {
  if (!event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();
  if (!["home", "drive"].includes(currentView)) return;
  dropArea.classList.toggle("dragging", type === "dragover");
  if (type === "drop") uploadFiles(Array.from(event.dataTransfer.files));
}));
dropArea.addEventListener("dragleave", event => {
  if (!dropArea.contains(event.relatedTarget)) dropArea.classList.remove("dragging");
});
document.addEventListener("keydown", event => {
  if (event.key === "/" && !/INPUT|TEXTAREA/.test(event.target.tagName) && !document.querySelector("dialog[open]")) {
    event.preventDefault(); document.getElementById("driveSearch").focus();
  }
});

loadFiles();
loadStorageInfo();
function toast(message) {
  const box = document.getElementById("toast");
  box.textContent = message; box.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => box.classList.remove("show"), 4500);
}

// The phone's back button goes up through folders.
window.addEventListener("popstate", event => {
  if (viewer.open) viewer.close();
  document.getElementById("driveSearch").value = "";
  currentPath = event.state?.path || "";
  showView("drive");
});

const sheet = document.getElementById("sheet");
document.getElementById("fab").addEventListener("click", () => sheet.showModal());
sheet.querySelectorAll("[data-action]").forEach(button => button.addEventListener("click", () => {
  sheet.close();
  document.getElementById(button.dataset.action).click();
}));

// A tap outside an open file menu only closes the menu.
document.addEventListener("click", event => {
  const menu = document.querySelector(".item-menu:not(.hidden)");
  if (!menu) return;
  if (event.target.closest(".menu-action")) menu.classList.add("hidden");
  else if (!event.target.closest(".item-menu-wrap")) {
    event.preventDefault(); event.stopPropagation(); menu.classList.add("hidden");
  }
}, true);

// Swipe: open or close the menu, and move between photos.
let startX = 0, startY = 0;
document.addEventListener("touchstart", event => {
  startX = event.touches[0].clientX; startY = event.touches[0].clientY;
}, {passive: true});
document.addEventListener("touchend", event => {
  const dx = event.changedTouches[0].clientX - startX, dy = event.changedTouches[0].clientY - startY;
  if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
  if (viewer.open) { if (event.target.closest("#viewerBody img")) step(dx < 0 ? 1 : -1); return; }
  if (window.innerWidth > 900 || event.target.closest(".chips") || document.querySelector("dialog[open]")) return;
  if (dx < 0) closeSidebar();
  else if (startX < 60) { sidebar.classList.add("open"); overlay.classList.add("show"); }
}, {passive: true});
