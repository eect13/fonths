const THEME_KEY = "fonths-site-theme";

const TOUR_ITEMS = {
  library: {
    title: "Library: Virtualized Specimen Grid, Multi-Select & Keyboard Nav",
    desc: "Instant preview rendering with bounded concurrency, Ctrl/Shift multi-select batch actions, keyboard navigation, SuperSearch filters, and honest Live vs. Settled badges.",
    src: "assets/screenshots/library.png",
    alt: "Fonths Library view showing font cards and instant activation controls",
  },
  inspector: {
    title: "Sticky Inspector: Honest Variable Controls, Download-Only & 1-Click Compare",
    desc: "Live variable weight sliders before download, italic-aware Weights, pure-Rust HarfRust OpenType toggles, Download-only offline staging, and 1-click Compare in Playground or Google Fonts lookup.",
    src: "assets/screenshots/inspector.png",
    alt: "Fonths Sticky Inspector showing variable weight controls and OpenType features",
  },
  playground: {
    title: "Editorial Playground: Italic, Measure, Scale Waterfall & Copy <link>",
    desc: "Compare headings and body fonts side-by-side with Italic toggles, Case Transform, 45ch/65ch/Full measure, H1–Caption Scale waterfall, clean CSS export, and Google Fonts <link> copy.",
    src: "assets/screenshots/playground.png",
    alt: "Fonths Playground editorial pairing workspace",
  },
  "smart-import": {
    title: "Smart Import & Watched Folders: Variable / Static Checklists",
    desc: "Link folders in place with lossless WOFF/WOFF2 SFNT unpacking and full family/cut preservation.",
    src: "assets/screenshots/smart-import.png",
    alt: "Fonths Smart Import checklist dialog",
  },
  duplicates: {
    title: "Duplicates Finder: SHA-256 Exact-Byte & System Overlap Audit",
    desc: "Parallel rayon hashing identifies byte-identical files and System > Google Fonts > Local naming collisions safely.",
    src: "assets/screenshots/duplicates.png",
    alt: "Fonths Duplicate Finder view",
  },
  settings: {
    title: "4-Tab Settings: General, Library & Sync, Cache Hygiene & Diagnostics",
    desc: "Clean tabbed settings with HKCU session telemetry, 1-click incomplete-family Repair, Windows Font Cache Service controls, and 3-tier verified cleanup across Fonths, Adobe, and Microsoft caches.",
    src: "assets/screenshots/settings.png",
    alt: "Fonths 4-tab Settings dialog",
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

  const updateFont = (family, isVariable) => {
    output.style.fontFamily = `"${family}", sans-serif`;
    for (const b of fontButtons) {
      b.classList.toggle("is-active", b.getAttribute("data-font") === family);
    }
    if (weightInput && weightVal) {
      weightInput.disabled = !isVariable;
      if (!isVariable) {
        output.style.fontWeight = "400";
        weightVal.textContent = "400";
      } else {
        output.style.fontWeight = weightInput.value;
        weightVal.textContent = weightInput.value;
      }
    }
  };

  for (const btn of fontButtons) {
    btn.addEventListener("click", () => {
      const family = btn.getAttribute("data-font");
      const isVariable = btn.getAttribute("data-variable") !== "false";
      if (family) updateFont(family, isVariable);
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

function initLivePreview() {
  const stage = document.getElementById("live-preview-stage");
  const cover = document.getElementById("live-preview-cover");
  const launchBtn = document.getElementById("launch-live-preview-btn");
  const routeButtons = Array.from(document.querySelectorAll("[data-preview-route]"));
  if (!stage || !cover || !launchBtn) return;

  let iframe = null;
  let currentRoute = "#/";

  const setActiveRoute = (route) => {
    currentRoute = route;
    for (const btn of routeButtons) {
      btn.classList.toggle("is-active", btn.getAttribute("data-preview-route") === route);
    }
  };

  const ensureLoaded = (route) => {
    if (route) setActiveRoute(route);
    if (!iframe) {
      iframe = document.createElement("iframe");
      iframe.id = "live-preview-iframe";
      iframe.className = "live-preview-iframe";
      iframe.title = "Fonths 2.12.6 Interactive Web Preview";
      iframe.loading = "lazy";
      iframe.src = `./app/${currentRoute}`;
      cover.hidden = true;
      stage.appendChild(iframe);
    } else if (route) {
      try {
        if (iframe.contentWindow) {
          iframe.contentWindow.location.hash = route;
        } else {
          iframe.src = `./app/${route}`;
        }
      } catch {
        iframe.src = `./app/${route}`;
      }
    }
  };

  launchBtn.addEventListener("click", () => ensureLoaded(currentRoute));
  for (const btn of routeButtons) {
    btn.addEventListener("click", () => {
      const route = btn.getAttribute("data-preview-route") || "#/";
      ensureLoaded(route);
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
      t.tabIndex = active ? 0 : -1;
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

  for (const t of tabs) {
    t.tabIndex = t.getAttribute("aria-selected") === "true" ? 0 : -1;
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => {
      const key = tab.getAttribute("data-tour");
      if (key) select(key);
    });

    tab.addEventListener("keydown", (event) => {
      let nextIdx = -1;
      if (event.key === "ArrowDown" || event.key === "ArrowRight") {
        nextIdx = (index + 1) % tabs.length;
      } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
        nextIdx = (index - 1 + tabs.length) % tabs.length;
      } else if (event.key === "Home") {
        nextIdx = 0;
      } else if (event.key === "End") {
        nextIdx = tabs.length - 1;
      }
      if (nextIdx < 0) return;
      event.preventDefault();
      const next = tabs[nextIdx];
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
  if (!(modal instanceof HTMLDialogElement) || !closeBtn || !titleEl || !(imgEl instanceof HTMLImageElement)) return;

  const open = (src, title) => {
    imgEl.src = src;
    imgEl.alt = title;
    titleEl.textContent = title;
    if (!modal.open) modal.showModal();
  };

  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target.closest("[data-lightbox-src]") : null;
    if (!target) return;
    const src = target.getAttribute("data-lightbox-src");
    const title = target.getAttribute("data-lightbox-title") || "Fonths Screenshot";
    if (src) open(src, title);
  });

  closeBtn.addEventListener("click", () => modal.close());

  // Fallback for browsers without <dialog closedby="any"> (e.g. Safari)
  if (!("closedBy" in HTMLDialogElement.prototype)) {
    const outside = (e) => {
      const r = modal.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    modal.addEventListener("pointerdown", (e) => {
      pressedOutside = outside(e);
    });
    modal.addEventListener("pointerup", (e) => {
      if (pressedOutside && outside(e)) modal.close();
    });
  }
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

function initMobileNav() {
  const toggle = document.getElementById("mobile-menu-toggle");
  const drawer = document.getElementById("mobile-nav");
  if (!toggle || !drawer) return;

  const setOpen = (open) => {
    drawer.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? "Close navigation menu" : "Open navigation menu");
  };

  toggle.addEventListener("click", () => {
    setOpen(drawer.hidden);
  });

  drawer.addEventListener("click", (event) => {
    if (event.target instanceof HTMLAnchorElement) setOpen(false);
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !drawer.hidden) setOpen(false);
  });
}

function initScrollSpy() {
  const links = Array.from(document.querySelectorAll('.nav-links a[href^="#"], .mobile-nav a[href^="#"]'));
  const sectionIds = ["preview", "features", "tour", "compare", "download", "faq"];
  const sections = sectionIds
    .map((id) => document.getElementById(id))
    .filter((el) => el instanceof HTMLElement);
  if (!links.length || !sections.length || typeof IntersectionObserver === "undefined") return;

  const setCurrent = (id) => {
    for (const a of links) {
      a.classList.toggle("is-current", a.getAttribute("href") === `#${id}`);
    }
  };

  const observer = new IntersectionObserver(
    (entries) => {
      const visible = entries
        .filter((e) => e.isIntersecting)
        .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
      if (visible[0]?.target?.id) {
        setCurrent(visible[0].target.id);
      }
    },
    { rootMargin: "-25% 0px -60% 0px", threshold: [0.1, 0.4] },
  );

  for (const sec of sections) observer.observe(sec);
}

initThemeToggle();
initSpecimenControls();
initLivePreview();
initTourTabs();
initLightbox();
initCopyCli();
initMobileNav();
initScrollSpy();
