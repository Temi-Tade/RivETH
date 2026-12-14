function COPY_ADDRESS(btn) {
    const select = btn.parentElement.querySelector("#accounts");
    const address = select ? select.value : "";
    if (!address || address === "---") return;

    const copyAction = navigator.clipboard && navigator.clipboard.writeText
        ? navigator.clipboard.writeText(address)
        : Promise.reject(new Error("Clipboard unavailable"));

    copyAction
        .then(() => {
            const feedback = btn.nextElementSibling;
            btn.style.display = "none";
            if (feedback) feedback.style.display = "inline-flex";
            setTimeout(() => {
                btn.style.display = "inline-flex";
                if (feedback) feedback.style.display = "none";
            }, 1800);
        })
        .catch(() => {
            CREATE_MODAL(`Selected account address:<br><code>${address}</code>`, "info");
        });
}

function CREATE_MODAL(content, variant = "error") {
    const modalBg = document.querySelector("#modalbg");
    const modalBody = document.querySelector("#modal .modal-body") || document.querySelector("#modal p");
    const closeBtn = document.querySelector("#close-btn") || document.querySelector("#modal button");

    if (!modalBg || !modalBody) return;

    modalBg.style.display = "grid";
    modalBody.classList.toggle("modal-error", variant === "error");
    modalBody.innerHTML = content;

    if (closeBtn) {
        closeBtn.onclick = function () {
            modalBg.style.display = "none";
        };
    }

    modalBg.onclick = function (e) {
        if (e.target === modalBg) {
            modalBg.style.display = "none";
        }
    };
}

function DONATE() {
    CREATE_MODAL(`
        <div id="donate">
            <h4>Support RivETH</h4>
            <p>Donations can be sent to: <code>0x49Df3350fafa751212cCa8AB631cEa6e6ACB2ce6</code> (ERC20)</p>
        </div>
    `, "info");
}

function TOGGLE_THEME(e) {
    let sessionData = {};
    try {
        sessionData = JSON.parse(localStorage.getItem("RivETHSessionData") || "{}") || {};
    } catch {
        sessionData = {};
    }

    const cssLink = document.querySelector("#csslink");
    const darkHref = cssLink ? (cssLink.dataset.darkHref || "./src/darkmode.css") : "./src/darkmode.css";

    if (e.checked) {
        if (cssLink) cssLink.href = darkHref;
        document.documentElement.setAttribute("data-theme", "dark");
        localStorage.setItem("RivETHSessionData", JSON.stringify({
            ...sessionData,
            theme: "dark"
        }));
    } else {
        if (cssLink) cssLink.href = "";
        document.documentElement.setAttribute("data-theme", "light");
        localStorage.setItem("RivETHSessionData", JSON.stringify({
            ...sessionData,
            theme: "light"
        }));
    }
}