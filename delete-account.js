// Account deletion from the web: proves ownership with a one-time code from Supabase Auth, then asks the Sara backend
// to delete the account. Uses only the public (publishable) key; the session lives in memory and dies with the tab.
"use strict";

// Production project. Both values are public and ship in the app too; never put a secret or service_role key here.
const CONFIG = {
  supabaseUrl: "https://owerfjpxacehjbstqnxy.supabase.co",
  supabasePublishableKey: "sb_publishable_IPfuKSvVItlr5j8vqfE7dw_cvPHjvXG",
  backendUrl: "https://sara-backend-epyx.onrender.com/api/v1",
};

const BLOCKER_TEXT = {
  ACTIVE_BOOKINGS: (b) => `Bookings in progress: ${b.booking_numbers.join(", ")}`,
  WORKER_JOBS: (b) => `Jobs assigned to you: ${b.booking_numbers.join(", ")}`,
  UNSETTLED_CASH: (b) => `Cash collected and not yet settled: ₹${((b.amount_paise || 0) / 100).toFixed(2)}`,
  SETTLEMENT_PENDING: () => "A cash settlement waiting for review",
};

const ERROR_TEXT = {
  ADMIN_ACCOUNT: "Admin accounts cannot be deleted online. Please contact us.",
  REAUTHENTICATION_REQUIRED: "Your code has expired. Please start again.",
  ACCOUNT_DELETED: "This account has already been deleted.",
};

let accessToken = null;
let email = "";

const $ = (id) => document.getElementById(id);

function configured() {
  return !CONFIG.supabaseUrl.includes("[") && !CONFIG.supabasePublishableKey.includes("[");
}

function show(step) {
  for (const id of ["step-email", "step-code", "step-confirm", "step-pending", "step-done"]) {
    $(id).hidden = id !== step;
  }
}

function say(text, isError = false) {
  const el = $("message");
  el.textContent = text;
  el.classList.toggle("error", isError);
}

async function busy(button, task) {
  if (button.disabled) return; // ignore double clicks
  button.disabled = true;
  try {
    await task();
  } catch (e) {
    say(e instanceof Error && e.message ? e.message : "Something went wrong. Please try again.", true);
  } finally {
    button.disabled = button.id === "delete" ? !$("understand").checked : false;
  }
}

async function auth(path, body) {
  const response = await fetch(`${CONFIG.supabaseUrl}/auth/v1/${path}`, {
    method: "POST",
    headers: { apikey: CONFIG.supabasePublishableKey, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (response.status === 429) throw new Error("Too many attempts. Please wait a minute and try again.");
  if (!response.ok) throw Object.assign(new Error(""), { status: response.status, data });
  return data;
}

async function backend(method, body) {
  const response = await fetch(`${CONFIG.backendUrl}/account/deletion`, {
    method,
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = data.error && data.error.code;
    throw new Error(ERROR_TEXT[code] || "We could not complete the request. Please try again or contact us.");
  }
  return data;
}

function showResult(result) {
  if (result.status === "DELETING" || result.status === "COMPLETED") {
    accessToken = null;
    show("step-done");
    say("");
    return;
  }
  if (result.status === "PENDING") {
    const list = $("blockers");
    list.replaceChildren(
      ...result.blockers.map((b) => {
        const li = document.createElement("li");
        li.textContent = (BLOCKER_TEXT[b.code] || (() => "Something on your account still needs to finish"))(b);
        return li;
      }),
    );
    show("step-pending");
    say("");
    return;
  }
  show("step-confirm");
}

document.addEventListener("DOMContentLoaded", () => {
  if (!configured()) {
    say("Online deletion is not available right now. Please email us (details below).", true);
    $("send").disabled = true;
    return;
  }

  $("send").addEventListener("click", (e) =>
    busy(e.currentTarget, async () => {
      email = $("email").value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Please enter a valid email address.");
      try {
        // create_user: false never creates an account for an unknown address.
        await auth("otp", { email, create_user: false });
      } catch (err) {
        if (!err.status) throw err;
        // Same answer whether or not the account exists, so this page cannot be used to probe for accounts.
      }
      show("step-code");
      say("If a Sara account uses this address, a code is on its way. It may take a minute.");
      $("code").focus();
    }),
  );

  $("verify").addEventListener("click", (e) =>
    busy(e.currentTarget, async () => {
      const token = $("code").value.trim();
      if (!/^\d{6,10}$/.test(token)) throw new Error("Enter the code from the email.");
      try {
        const session = await auth("verify", { type: "email", email, token });
        accessToken = session.access_token;
      } catch (err) {
        if (!err.status) throw err;
        throw new Error("That code is wrong or has expired. Check the email or start again.");
      }
      $("account-line").textContent = `Signed in as ${email}.`;
      showResult(await backend("GET"));
      if (!$("step-confirm").hidden) say("");
    }),
  );

  $("restart").addEventListener("click", () => {
    accessToken = null;
    $("code").value = "";
    show("step-email");
    say("");
  });

  $("understand").addEventListener("change", (e) => {
    $("delete").disabled = !e.currentTarget.checked;
  });

  $("delete").addEventListener("click", (e) =>
    busy(e.currentTarget, async () => {
      if (!$("understand").checked) return;
      showResult(await backend("POST", { confirm: true, source: "WEB" }));
    }),
  );
});
