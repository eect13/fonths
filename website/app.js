const THEME_KEY = "fonths-site-theme";

const TOUR_ITEMS = {
  library: {
    title: "Library — Virtualized Specimen Grid & Instant Activation",
    desc: "Instant preview rendering with bounded concurrency, SuperSearch technical filters, and honest Live vs. Settled vs. Library badges.",
    src: "assets/screenshots/library.png",
    alt: "Fonths Library view showing font cards and instant activation controls",
  },
  inspector: {
    title: "Sticky Inspector — Sample, Weights, OpenType & Custom Axes",
    desc: "Live variable axes, optical sizing, sibling static cuts, and pure-Rust HarfRust OpenType feature toggles inside one docked inspector.",
    src: "assets/screenshots/inspector.png",
    alt: "Fonths Sticky Inspector showing OpenType features and axis controls",
  },
  playground: {
    title: "Playground — Hang-Free Pairing & Specimen Studio",
    desc: "Compare headings and body fonts side-by-side with unified fuzzy font search, waterfall scales, and custom tracking or line height.",
    src: "assets/screenshots/playground.png",
    alt: "Fonths Playground pairing workspace",
  },
  "smart-import": {
    title: "Smart Import & Watched Folders — Variable / Static Checklists",
    desc: "Link folders in place with lossless WOFF/WOFF2 SFNT unpacking and full family/cut preservation.",
    src: "assets/screenshots/smart-import.png",
    alt: "Fonths Smart Import checklist dialog",
  },
  duplicates: {
    title: "Duplicates Finder — SHA-256 Exact-Byte & System Overlap Audit",
    desc: "Parallel rayon hashing identifies byte-identical files and System > Google Fonts > Local naming collisions safely.",
    src: "assets/screenshots/duplicates.png",
    alt: "Fonths Duplicate Finder view",
  },
  settings: {
    title: "Diagnostics & Verified Font Cache Hygiene",
    desc: "Check HKCU session sync health, manage Windows Font Cache Service prompts, and run 3-tier verified cleanup across Fonths, Adobe, and Microsoft caches.",
    src: "assets/screenshots/settings.png",
    alt: "Fonths Diagnostics and Font Cache Hygiene settings",
  },
};

function initThemeToggle() {
  const btn = document.getElementById("theme-toggle");
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (!btn) return;

  const apply = (theme) => {
    document.documentElement.setAttribute("data-theme", theme);
    btn.setAttribute("aria-pressed", String(theme === "light"));
    if (themeMeta) {
      themeMeta.setAttribute("content", theme === "light" ? "#f3efe6" : "#0c0c0d");
    }
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Ignore storage failures in restricted contexts.
    }
  };

  let initial = "dark";
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") initial = saved;
  } catch {
    // Keep default dark theme.
  }
  apply(initial);

  btn.addEventListener("click", () => {
    const current = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
    apply(current === "light" ? "dark" : "light");
  });
}

function initSpecimenControls() {
  const output = document.getElementById("specimen-output");
  const weightInput = document.getElementById("spec-weight");
  const sizeInput = document.getElementById("spec-size");
  const italicBtn = document.getElementById("spec-italic");
  const weightVal = document.getElementById("spec-weight-val");
  const sizeVal = document.getElementById("spec-size-val");
  const fontButtons = Array.from(document.querySelectorAll(".font-switcher .pill-btn[data-font]"));

  if (!output) return;

  const updateFont = (family) => {
    output.style.fontFamily = `"${family}", sans-serif`;
    for (const b of fontButtons) {
      b.classList.toggle("is-active", b.getAttribute("data-font") === family);
    }
  };

  for (const btn of fontButtons) {
    btn.addEventListener("click", () => {
      const family = btn.getAttribute("data-font");
      if (family) updateFont(family);
    });
  }

  if (italicBtn) {
    italicBtn.addEventListener("click", () => {
      const next = !italicBtn.classList.contains("is-active");
      italicBtn.classList.toggle("is-active", next);
      italicBtn.setAttribute("aria-pressed", String(next));
      output.style.fontStyle = next ? "italic" : "normal";
    });
  }

  if (weightInput && weightVal) {
    weightInput.addEventListener("input", () => {
      const v = weightInput.value;
      output.style.fontWeight = v;
      weightVal.textContent = v;
    });
  }

  if (sizeInput && sizeVal) {
    sizeInput.addEventListener("input", () => {
      const v = `${sizeInput.value}px`;
      output.style.fontSize = v;
      sizeVal.textContent = v;
    });
  }
}

function initTourTabs() {
  const tabs = Array.from(document.querySelectorAll(".tour-tab"));
  const titleEl = document.getElementById("tour-caption-title");
  const descEl = document.getElementById("tour-caption-desc");
  const imgEl = document.getElementById("tour-image");
  const expandBtn = document.getElementById("tour-expand-btn");
  const imgTrigger = document.getElementById("tour-image-trigger");

  if (!tabs.length || !titleEl || !descEl || !(imgEl instanceof HTMLImageElement)) return;

  const select = (key) => {
    const item = TOUR_ITEMS[key];
    if (!item) return;
    for (const t of tabs) {
      const active = t.getAttribute("data-tour") === key;
      t.classList.toggle("is-active", active);
      t.setAttribute("aria-selected", String(active));
    }
    titleEl.textContent = item.title;
    descEl.textContent = item.desc;
    imgEl.src = item.src;
    imgEl.alt = item.alt;
    for (const trigger of [expandBtn, imgTrigger]) {
      if (!trigger) continue;
      trigger.setAttribute("data-lightbox-src", item.src);
      trigger.setAttribute("data-lightbox-title", item.title);
    }
  };

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => {
      const key = tab.getAttribute("data-tour");
      if (key) select(key);
    });

    tab.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const next = tabs[(index + delta + tabs.length) % tabs.length];
      next.focus();
      const key = next.getAttribute("data-tour");
      if (key) select(key);
    });
  });
}

function initLightbox() {
  const modal = document.getElementById("lightbox");
  const closeBtn = document.getElementById("lightbox-close");
  const titleEl = document.getElementById("lightbox-title");
  const imgEl = document.getElementById("lightbox-image");
  if (!modal || !closeBtn || !titleEl || !(imgEl instanceof HTMLImageElement)) return;

  let lastTrigger = null;

  const close = () => {
    if (modal.hidden) return;
    modal.hidden = true;
    document.body.style.overflow = "";
    if (lastTrigger instanceof HTMLElement) lastTrigger.focus();
  };

  const open = (src, title, trigger) => {
    lastTrigger = trigger;
    imgEl.src = src;
    imgEl.alt = title;
    titleEl.textContent = title;
    modal.hidden = false;
    document.body.style.overflow = "hidden";
    closeBtn.focus();
  };

  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target.closest("[data-lightbox-src]") : null;
    if (!target) return;
    const src = target.getAttribute("data-lightbox-src");
    const title = target.getAttribute("data-lightbox-title") || "Fonths Screenshot";
    if (src) open(src, title, target);
  });

  closeBtn.addEventListener("click", close);
  modal.addEventListener("click", (event) => {
    if (event.target === modal) close();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close();
  });
}

function initCopyCli() {
  const btn = document.getElementById("copy-cli-btn");
  const label = document.getElementById("copy-cli-label");
  const snippet = document.getElementById("cli-snippet");
  if (!btn || !label || !snippet) return;

  btn.addEventListener("click", async () => {
    const text = snippet.textContent?.trim() ?? "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      const original = label.textContent;
      label.textContent = "Copied!";
      window.setTimeout(() => {
        label.textContent = original;
      }, 1800);
    } catch {
      // Clipboard unavailable in unprivileged context.
    }
  });
}

initThemeToggle();
initSpecimenControls();
initTourTabs();
initLightbox();
initCopyCli();
