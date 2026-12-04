const CONFIG = {
  instagramUrl: "https://instagram.com/socialyze.creative",
  cartStorageKey: "socialyze_cart_v2"
};

const $ = (selector, scope = document) => scope.querySelector(selector);
const $$ = (selector, scope = document) => [...scope.querySelectorAll(selector)];

const currentUser = window.SOCIALYZE_USER || {
  isAuthenticated: false,
  isStaff: false,
  fullName: "",
  email: "",
  phone: ""
};

let cart = [];
try {
  const saved = JSON.parse(localStorage.getItem(CONFIG.cartStorageKey) || "[]");
  if (Array.isArray(saved)) cart = saved;
} catch {
  cart = [];
}

function rupiah(n) {
  return "Rp" + Number(n || 0).toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[char]));
}

function saveCart() {
  localStorage.setItem(CONFIG.cartStorageKey, JSON.stringify(cart));
  renderCart();
}

function renderCart() {
  const countEl = $("#cartCount");
  const textEl = $("#cartText");
  const totalEl = $("#cartTotal");
  const cartItemsEl = $("#cartItems");
  const summaryItemsEl = $("#summaryItems");
  const summaryTotalEl = $("#summaryTotal");

  if (countEl) countEl.textContent = String(cart.length);
  if (textEl) {
    textEl.textContent = cart.length
      ? cart.map(item => item.name).join(" • ")
      : "Belum ada paket dipilih";
  }

  const total = cart.reduce((sum, item) => sum + Number(item.price || 0), 0);
  if (totalEl) totalEl.textContent = rupiah(total);

  if (cartItemsEl) {
    cartItemsEl.innerHTML = cart.length
      ? cart
          .map(
            (item, i) =>
              `<div class="cart-item"><span><b>${escapeHtml(item.name)}</b><small>${rupiah(item.price)}</small></span><button type="button" class="cart-remove" data-remove-cart="${i}" aria-label="Hapus ${escapeHtml(item.name)}">🗑 Hapus</button></div>`
          )
          .join("")
      : '<p class="cart-empty">Keranjang masih kosong. Pilih paket di atas untuk memulai.</p>';
  }

  if (summaryItemsEl) {
    summaryItemsEl.innerHTML = cart.length
      ? cart
          .map(
            item =>
              `<div class="summary-line"><span>${escapeHtml(item.name)}</span><span>${rupiah(item.price)}</span></div>`
          )
          .join("")
      : "<p>Belum ada paket.</p>";
  }

  if (summaryTotalEl) summaryTotalEl.textContent = rupiah(total);
}

function showInlineError(elId, message) {
  const box = document.getElementById(elId);
  if (!box) return;
  if (!message) {
    box.hidden = true;
    box.textContent = "";
  } else {
    box.hidden = false;
    box.textContent = message;
  }
}

document.addEventListener("click", event => {
  const removeButton = event.target.closest("[data-remove-cart]");
  if (removeButton) {
    cart.splice(Number(removeButton.dataset.removeCart), 1);
    saveCart();
  }
});

$("#clearCart")?.addEventListener("click", () => {
  if (!cart.length) return;
  cart = [];
  saveCart();
});

$("#cancelCheckout")?.addEventListener("click", () => closeModal("checkoutModal"));

$$(".add-package").forEach(button =>
  button.addEventListener("click", () => {
    cart.push({
      id: button.dataset.packageId || "",
      name: button.dataset.package,
      price: Number(button.dataset.price)
    });
    saveCart();
    const oldText = button.innerHTML;
    button.innerHTML = "Ditambahkan ✓";
    setTimeout(() => {
      button.innerHTML = oldText;
    }, 1200);
    $("#cartCount")?.animate?.(
      [{ transform: "scale(1)" }, { transform: "scale(1.35)" }, { transform: "scale(1)" }],
      { duration: 350 }
    );
  })
);

function openModal(id) {
  const modal = document.getElementById(id);
  if (!modal) return;
  modal.classList.add("is-open");
  modal.setAttribute("aria-hidden", "false");
  document.body.classList.add("modal-open");
  const focusable = $("button, input, textarea, a", modal);
  setTimeout(() => focusable?.focus(), 50);
}

function closeModal(id) {
  const modal = document.getElementById(id);
  if (!modal) return;
  modal.classList.remove("is-open");
  modal.setAttribute("aria-hidden", "true");
  if (!$(".modal-backdrop.is-open")) document.body.classList.remove("modal-open");
}

function prefillCheckoutForm() {
  const form = $("#checkoutForm");
  if (!form || !currentUser.isAuthenticated) return;
  const nameInput = form.querySelector('input[name="name"]');
  const emailInput = form.querySelector('input[name="email"]');
  const phoneInput = form.querySelector('input[name="phone"]');
  if (nameInput && !nameInput.value && currentUser.fullName) {
    nameInput.value = currentUser.fullName;
  }
  if (emailInput && !emailInput.value && currentUser.email) {
    emailInput.value = currentUser.email;
  }
  if (phoneInput && !phoneInput.value && currentUser.phone) {
    phoneInput.value = currentUser.phone;
  }
}

$("#openCheckout")?.addEventListener("click", () => {
  if (!cart.length) {
    $("#packages")?.scrollIntoView({ behavior: "smooth" });
    if ($("#cartText")) $("#cartText").textContent = "Pilih paket di atas terlebih dahulu.";
    return;
  }

  // Revisi 1: Arahkan ke login / daftar pengguna baru dulu sebelum bisa checkout
  if (!currentUser.isAuthenticated) {
    window.location.href = "/login/?next=" + encodeURIComponent("/?checkout=1") + "&reason=checkout";
    return;
  }

  renderCart();
  prefillCheckoutForm();
  showInlineError("checkoutError", "");
  openModal("checkoutModal");
});

$$("[data-close]").forEach(button =>
  button.addEventListener("click", () => closeModal(button.dataset.close))
);
$$(".modal-backdrop").forEach(backdrop =>
  backdrop.addEventListener("click", event => {
    if (event.target === backdrop) closeModal(backdrop.id);
  })
);
document.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    $$(".modal-backdrop.is-open").forEach(modal => closeModal(modal.id));
  }
});

$$(".filter-button").forEach(button =>
  button.addEventListener("click", () => {
    $$(".filter-button").forEach(item => item.classList.toggle("active", item === button));
    const filter = button.dataset.filter;
    $$(".portfolio-item").forEach(
      item => (item.hidden = filter !== "all" && item.dataset.category !== filter)
    );
  })
);

$$(".portfolio-item").forEach(item =>
  item.addEventListener("click", () => {
    $("#modalTitle").textContent = item.dataset.title || "";
    $("#modalDescription").textContent = item.dataset.description || "";
    const image = $("#modalImage");
    const cardImage = item.querySelector(".portfolio-image img");
    const imagePath = (cardImage && cardImage.getAttribute("src")) || item.dataset.image || "";
    image.alt = item.dataset.title || "Foto portfolio Socialyze";
    image.style.display = imagePath ? "block" : "none";
    image.onerror = () => {
      image.style.display = "none";
    };
    if (imagePath) image.src = imagePath;
    openModal("portfolioModal");
  })
);

async function postJSON(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error(data.error || "Permintaan gagal dikirim. Coba lagi.");
    err.data = data;
    err.status = response.status;
    throw err;
  }
  return data;
}

$("#checkoutForm")?.addEventListener("submit", async event => {
  event.preventDefault();
  showInlineError("checkoutError", "");
  if (!cart.length) {
    showInlineError("checkoutError", "Keranjang Anda masih kosong.");
    return;
  }

  if (!currentUser.isAuthenticated) {
    window.location.href = "/login/?next=" + encodeURIComponent("/?checkout=1") + "&reason=checkout";
    return;
  }

  const formEl = event.currentTarget;
  const form = new FormData(formEl);
  const payment = form.get("payment");
  if (!payment) {
    showInlineError("checkoutError", "Silakan pilih metode pembayaran.");
    return;
  }

  const submitButton = formEl.querySelector('button[type="submit"]');
  const oldText = submitButton.textContent;
  submitButton.disabled = true;
  submitButton.textContent = "Memproses...";

  try {
    const order = await postJSON("/api/orders/", {
      name: form.get("name"),
      email: form.get("email"),
      phone: form.get("phone"),
      notes: form.get("notes"),
      payment,
      items: cart
    });

    if (!order.redirect_url) {
      throw new Error("Alamat halaman pembayaran tidak ditemukan.");
    }

    window.location.href = order.redirect_url;
  } catch (error) {
    if (error?.status === 401 && error?.data?.loginUrl) {
      window.location.href = error.data.loginUrl;
      return;
    }
    showInlineError("checkoutError", error.message || "Terjadi kesalahan saat mengirim pesanan.");
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = oldText;
  }
});

$("#openConsultation")?.addEventListener("click", () => {
  showInlineError("consultationError", "");
  openModal("consultationModal");
});

$("#consultationForm")?.addEventListener("submit", async event => {
  event.preventDefault();
  showInlineError("consultationError", "");
  const formEl = event.currentTarget;
  const form = new FormData(formEl);
  const submitButton = formEl.querySelector('button[type="submit"]');
  const oldText = submitButton.textContent;
  submitButton.disabled = true;
  submitButton.textContent = "Mengirim...";

  try {
    const resData = await postJSON("/api/consultations/", {
      name: form.get("name"),
      email: form.get("email"),
      service: form.get("service"),
      budget: form.get("budget"),
      brief: form.get("brief")
    });
    formEl.reset();
    closeModal("consultationModal");
    if ($("#successMark")) {
      $("#successMark").textContent = "✓";
      $("#successMark").style.background = "";
      $("#successMark").style.color = "";
    }
    $("#successEyebrow").textContent = "KONSULTASI DITERIMA";
    $("#successTitle").textContent = "Terima kasih telah menghubungi kami!";
    $("#successMessage").textContent = `Terima kasih, ${resData.name}. Permintaan konsultasi berhasil disimpan. Tim Socialyze akan segera menghubungi Anda.`;
    $("#referenceId").textContent = resData.id;
    $("#successExtraNote").textContent = "Data konsultasi Anda sudah masuk ke sistem Socialyze Creative.";
    if ($("#successPrimaryBtn")) $("#successPrimaryBtn").hidden = true;
    if ($("#successRetryForm")) $("#successRetryForm").hidden = true;
    openModal("successModal");
  } catch (error) {
    showInlineError("consultationError", error.message || "Gagal mengirim konsultasi.");
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = oldText;
  }
});

const menuToggle = $("#menuToggle");
menuToggle?.addEventListener("click", () => {
  const nav = $("#mainNav");
  const opened = nav.classList.toggle("is-open");
  menuToggle.setAttribute("aria-expanded", String(opened));
  menuToggle.textContent = opened ? "×" : "☰";
});
$$(".nav a").forEach(link =>
  link.addEventListener("click", () => {
    $("#mainNav")?.classList.remove("is-open");
    menuToggle?.setAttribute("aria-expanded", "false");
    if (menuToggle) menuToggle.textContent = "☰";
  })
);

const revealObserver =
  "IntersectionObserver" in window
    ? new IntersectionObserver(
        entries => {
          entries.forEach(entry => {
            if (entry.isIntersecting) {
              entry.target.classList.add("visible");
              revealObserver.unobserve(entry.target);
            }
          });
        },
        { threshold: 0.12 }
      )
    : null;
$$(".reveal").forEach(item =>
  revealObserver ? revealObserver.observe(item) : item.classList.add("visible")
);

if ($("#year")) $("#year").textContent = String(new Date().getFullYear());
if ($("#instagramLink")) $("#instagramLink").href = CONFIG.instagramUrl;

const footerConsultation = document.getElementById("footerConsultation");
if (footerConsultation) {
  footerConsultation.addEventListener("click", () =>
    document.getElementById("openConsultation")?.click()
  );
}

renderCart();

// Auto-handle checkout redirect back after login/register & server-verified payment result
(function handleUrlStates() {
  const params = new URLSearchParams(window.location.search);
  const paymentResult = window.SOCIALYZE_PAYMENT_RESULT;

  if (paymentResult) {
    const mark = $("#successMark");
    const eyebrow = $("#successEyebrow");
    const title = $("#successTitle");
    const msg = $("#successMessage");
    const refEl = $("#referenceId");
    const extra = $("#successExtraNote");
    const primaryBtn = $("#successPrimaryBtn");
    const retryForm = $("#successRetryForm");

    if (refEl) refEl.textContent = paymentResult.reference || "SOC-ORDER";

    if (paymentResult.paymentStatus === "SUCCESS") {
      cart = [];
      saveCart();
      if (mark) {
        mark.textContent = "✓";
        mark.style.background = "";
        mark.style.color = "";
      }
      if (eyebrow) eyebrow.textContent = "PEMBAYARAN BERHASIL";
      if (title) title.textContent = "Terima Kasih! Transaksi Berhasil.";
      if (msg) {
        msg.textContent =
          "Pembayaran kamu telah berhasil diterima. Terima kasih telah mempercayakan kebutuhan digital brand kamu kepada Socialyze Creative Agency. Tim kami akan segera memproses pesananmu.";
      }
      if (extra) {
        extra.textContent = `Metode: ${paymentResult.paymentLabel} · Total dibayar: ${paymentResult.totalFormatted}`;
      }
      if (primaryBtn) {
        primaryBtn.hidden = false;
        primaryBtn.href = paymentResult.dashboardUrl || "/my-dashboard/";
        primaryBtn.textContent = "Lihat Pesanan Saya ↗";
      }
      if (retryForm) retryForm.hidden = true;
    } else if (paymentResult.paymentStatus === "PENDING") {
      if (mark) {
        mark.textContent = "◷";
        mark.style.background = "#fff0c2";
        mark.style.color = "#7a5200";
      }
      if (eyebrow) eyebrow.textContent = "MENUNGGU PEMBAYARAN";
      if (title) title.textContent = "Pembayaran Menunggu Konfirmasi.";
      if (msg) {
        msg.textContent =
          "Pesanan kamu sudah tercatat, namun pembayaran belum selesai dikonfirmasi. Selesaikan pembayaran agar tim Socialyze dapat segera memproses project kamu.";
      }
      if (extra) {
        extra.textContent = `Metode: ${paymentResult.paymentLabel} · Total tagihan: ${paymentResult.totalFormatted}`;
      }
      if (primaryBtn) {
        primaryBtn.hidden = false;
        primaryBtn.href = paymentResult.paymentUrl;
        primaryBtn.textContent = "Selesaikan Pembayaran ↗";
      }
      if (retryForm) retryForm.hidden = true;
    } else {
      if (mark) {
        mark.textContent = "✕";
        mark.style.background = "#fbe2e2";
        mark.style.color = "#8b1e1e";
      }
      if (eyebrow) eyebrow.textContent = "PEMBAYARAN BELUM BERHASIL";
      if (title) title.textContent = "Transaksi Dibatalkan atau Gagal.";
      if (msg) {
        msg.textContent =
          "Pembayaran belum berhasil diselesaikan atau telah dibatalkan. Kamu dapat mencoba bayar ulang atau melihat status pesanan di Client Portal.";
      }
      if (extra) {
        extra.textContent = `Metode: ${paymentResult.paymentLabel} · Total tagihan: ${paymentResult.totalFormatted}`;
      }
      if (primaryBtn) {
        primaryBtn.hidden = false;
        primaryBtn.href = paymentResult.dashboardUrl || "/my-dashboard/";
        primaryBtn.textContent = "Lihat Pesanan Saya ↗";
      }
      if (retryForm) {
        retryForm.hidden = false;
        retryForm.action = paymentResult.retryUrl;
      }
    }

    openModal("successModal");
    window.history.replaceState({}, "", window.location.pathname);
    return;
  }

  if (params.get("checkout") === "1" && currentUser.isAuthenticated && cart.length > 0) {
    renderCart();
    prefillCheckoutForm();
    openModal("checkoutModal");
    window.history.replaceState({}, "", window.location.pathname);
  }
})();

/* Guided wizard for consultation form */
(function initGuidedFlows() {
  const consult = document.querySelector("#consultationForm");
  if (!consult || consult.dataset.wizardReady) return;
  consult.dataset.wizardReady = "1";
  const grid = consult.querySelector(".consultation-form-grid");
  if (!grid) return;
  const labels = [...grid.querySelectorAll(":scope > label")];
  const disclaimer = consult.querySelector(".summary-disclaimer");
  const submit = consult.querySelector('button[type="submit"]');
  const groups = [labels.slice(0, 2), labels.slice(2, 4), labels.slice(4)];

  const bar = document.createElement("div");
  bar.className = "flow-progress";
  bar.setAttribute("aria-label", "Progress proses");
  groups.forEach((_, idx) => {
    const s = document.createElement("span");
    if (idx === 0) s.classList.add("active");
    bar.appendChild(s);
  });
  consult.parentNode.insertBefore(bar, consult);

  const steps = [];
  let current = 0;

  function show(n) {
    current = n;
    steps.forEach((s, i) => (s.hidden = i !== n));
    [...bar.children].forEach((s, i) => s.classList.toggle("active", i <= n));
    consult.closest(".modal")?.scrollTo({ top: 0, behavior: "smooth" });
  }

  groups.forEach((nodes, i) => {
    const step = document.createElement("section");
    step.className = "flow-step";
    step.hidden = i !== 0;
    const label = document.createElement("p");
    label.className = "flow-step-label";
    label.textContent = `LANGKAH 0${i + 1} / 0${groups.length}`;
    step.appendChild(label);
    nodes.forEach(node => step.appendChild(node));

    const actions = document.createElement("div");
    actions.className = "flow-actions";
    if (i > 0) {
      const back = document.createElement("button");
      back.type = "button";
      back.className = "button button-cancel";
      back.textContent = "← Kembali";
      back.addEventListener("click", () => show(i - 1));
      actions.appendChild(back);
    }
    if (i < groups.length - 1) {
      const next = document.createElement("button");
      next.type = "button";
      next.className = "button button-lime";
      next.textContent = "Lanjutkan →";
      next.addEventListener("click", () => {
        const reqFields = [...step.querySelectorAll("input[required],select[required],textarea[required]")];
        for (const f of reqFields) {
          if (!f.checkValidity()) {
            f.reportValidity();
            return;
          }
        }
        show(i + 1);
      });
      actions.appendChild(next);
    }
    step.appendChild(actions);
    consult.insertBefore(step, consult.firstChild);
    steps.push(step);
  });

  const finalStep = steps[steps.length - 1];
  if (disclaimer) finalStep.appendChild(disclaimer);
  if (submit) finalStep.appendChild(submit);
})();
