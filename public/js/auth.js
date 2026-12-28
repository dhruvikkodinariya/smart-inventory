document.addEventListener('DOMContentLoaded', () => {
    firebase.initializeApp(FIREBASE_CONFIG);
    const auth = firebase.auth();

    let otpVerified = false; // Gate flag

    // ── Tab Switching ──────────────────────────────────────────────────────
    const loginTab    = document.getElementById('login-tab');
    const registerTab = document.getElementById('register-tab');
    const loginForm   = document.getElementById('login-form');
    const registerForm = document.getElementById('register-form');
    const forgotPanel  = document.getElementById('forgot-password-panel');

    loginTab?.addEventListener('click', () => {
        loginTab.classList.add('active'); registerTab.classList.remove('active');
        loginForm.style.display = 'block'; registerForm.style.display = 'none';
        if (forgotPanel) forgotPanel.style.display = 'none';
    });
    registerTab?.addEventListener('click', () => {
        registerTab.classList.add('active'); loginTab.classList.remove('active');
        registerForm.style.display = 'block'; loginForm.style.display = 'none';
        if (forgotPanel) forgotPanel.style.display = 'none';
    });

    // ── FORGOT PASSWORD FLOW ───────────────────────────────────────────────
    const forgotLink     = document.getElementById('forgot-password-link');
    const fpBackBtn      = document.getElementById('fp-back-btn');
    const fpEmailInput   = document.getElementById('fp-email');
    const fpSendOtpBtn   = document.getElementById('fp-send-otp-btn');
    const fpStep2        = document.getElementById('fp-step-2');
    const fpResetBtn     = document.getElementById('fp-reset-btn');
    const fpEtherealWrap = document.getElementById('fp-ethereal-container');

    forgotLink?.addEventListener('click', () => {
        if (loginForm) loginForm.style.display = 'none';
        if (registerForm) registerForm.style.display = 'none';
        if (forgotPanel) forgotPanel.style.display = 'block';
        const prefill = document.getElementById('login-email')?.value?.trim();
        if (prefill && fpEmailInput && !fpEmailInput.value) fpEmailInput.value = prefill;
    });

    fpBackBtn?.addEventListener('click', () => {
        if (forgotPanel) forgotPanel.style.display = 'none';
        if (loginForm) loginForm.style.display = 'block';
    });

    fpSendOtpBtn?.addEventListener('click', async () => {
        const email = fpEmailInput?.value.trim();
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return showToast('Please enter a valid registered email.', 'error');
        }
        fpSendOtpBtn.disabled = true;
        fpSendOtpBtn.textContent = 'Sending...';
        try {
            const resp = await API.auth.sendResetOtp({ email });
            if (fpStep2) fpStep2.style.display = 'block';
            if (fpEtherealWrap) fpEtherealWrap.innerHTML = '';
            if (resp.testMode && resp.previewUrl) {
                showToast(`🧪 Reset OTP sent to Ethereal test inbox.`, 'info');
                if (fpEtherealWrap) {
                    fpEtherealWrap.innerHTML = `
                        <div style="background:rgba(99,102,241,0.12);border:1px solid rgba(99,102,241,0.35);border-radius:10px;padding:0.85rem;margin-top:0.75rem;font-size:0.8rem;color:#cbd5e1;">
                            <strong style="color:#a78bfa;display:block;margin-bottom:0.25rem;">🧪 Test Mode — Reset OTP Preview</strong>
                            ${resp.smtpError ? `<div style="color:#fbbf24;font-size:0.75rem;margin-bottom:0.35rem;">⚠️ ${resp.smtpError}</div>` : ''}
                            <a href="${resp.previewUrl}" target="_blank" rel="noopener" style="color:#60a5fa;word-break:break-all;text-decoration:underline;">${resp.previewUrl}</a>
                        </div>
                    `;
                }
            } else {
                showToast(`✉️ Password reset OTP sent to ${email}!`, 'success');
            }
            fpSendOtpBtn.textContent = 'Resend';
        } catch (err) {
            showToast(err.message || 'Could not send reset OTP', 'error');
            fpSendOtpBtn.textContent = 'Send OTP';
        } finally {
            fpSendOtpBtn.disabled = false;
        }
    });

    fpResetBtn?.addEventListener('click', async () => {
        const email = fpEmailInput?.value.trim();
        const otp = document.getElementById('fp-otp')?.value.trim();
        const newPassword = document.getElementById('fp-new-password')?.value || '';
        const confirmPassword = document.getElementById('fp-confirm-password')?.value || '';

        if (!email || !otp) return showToast('Enter your email and 6-digit OTP.', 'error');
        if (newPassword.length < 6) return showToast('New password must be at least 6 characters.', 'error');
        if (newPassword !== confirmPassword) return showToast('Passwords do not match.', 'error');

        fpResetBtn.disabled = true;
        fpResetBtn.textContent = 'Resetting...';
        try {
            await API.auth.resetPassword({ email, otp, newPassword });
            showToast('✅ Password updated! Sign in with your new password.', 'success');
            if (forgotPanel) forgotPanel.style.display = 'none';
            if (loginForm) loginForm.style.display = 'block';
            const loginEmailEl = document.getElementById('login-email');
            const loginPwdEl = document.getElementById('login-password');
            if (loginEmailEl) loginEmailEl.value = email;
            if (loginPwdEl) loginPwdEl.value = '';
            if (fpStep2) fpStep2.style.display = 'none';
            if (fpEtherealWrap) fpEtherealWrap.innerHTML = '';
        } catch (err) {
            showToast(err.message || 'Password reset failed', 'error');
        } finally {
            fpResetBtn.disabled = false;
            fpResetBtn.textContent = 'Reset Password';
        }
    });

    // ── Role Toggle: show/hide Admin or Join fields ────────────────────────
    const regRole     = document.getElementById('reg-role');
    const adminFields = document.getElementById('admin-fields');
    const joinFields  = document.getElementById('join-fields');

    regRole?.addEventListener('change', () => {
        if (regRole.value === 'Admin') {
            adminFields.style.display = 'block';
            joinFields.style.display  = 'none';
        } else {
            adminFields.style.display = 'none';
            joinFields.style.display  = 'block';
        }
    });

    // ── Toggle Password Visibility ─────────────────────────────────────────
    document.querySelectorAll('.toggle-password').forEach(btn => {
        btn.addEventListener('click', function () {
            const input = this.previousElementSibling;
            input.type = input.type === 'password' ? 'text' : 'password';
        });
    });

    // ── OTP: Send OTP ─────────────────────────────────────────────────────
    const sendOtpBtn  = document.getElementById('send-otp-btn');
    const resendBtn   = document.getElementById('resend-otp-btn');
    const otpStep     = document.getElementById('otp-step');
    const regGate     = document.getElementById('reg-gate');
    const emailInput  = document.getElementById('reg-email');

    async function sendOtp(isResend = false) {
        const email = emailInput?.value.trim();
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            showToast('Please enter a valid email address first.', 'error');
            return;
        }

        const btn = isResend ? resendBtn : sendOtpBtn;
        const origText = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Sending...';

        try {
            const nameVal = document.getElementById('reg-name')?.value.trim() || '';
            const resp = await API.otp.send({ email, name: nameVal });

            otpStep.classList.add('visible');

            if (resp.testMode && resp.previewUrl) {
                // Ethereal test mode — show a clickable notice
                showToast(`🧪 Test email sent! <a href="${resp.previewUrl}" target="_blank" style="color:#a78bfa;text-decoration:underline;">Click here to view OTP email</a>`, 'info');
                // Also print to console for convenience
                console.log('%c📧 Test OTP Email Preview:', 'color:#a78bfa;font-weight:bold;font-size:14px;');
                console.log('%c👉 ' + resp.previewUrl, 'color:#60a5fa;');
                // Show a visible banner on the page
                showEtherealBanner(resp.previewUrl, resp.smtpError);
            } else {
                showToast(`✉️ OTP sent to ${email} — check your inbox!`, 'success');
            }

            if (sendOtpBtn) sendOtpBtn.textContent = 'Resend';
        } catch (err) {
            showToast(err.message || 'Failed to send OTP', 'error');
        } finally {
            btn.disabled = false;
            if (btn.textContent === 'Sending...') {
                btn.textContent = isResend ? 'Resend OTP' : 'Resend';
            }
        }
    }

    sendOtpBtn?.addEventListener('click', () => sendOtp(false));
    resendBtn?.addEventListener('click', () => sendOtp(true));

    // ── OTP: Verify OTP ────────────────────────────────────────────────────
    const verifyOtpBtn = document.getElementById('verify-otp-btn');

    verifyOtpBtn?.addEventListener('click', async () => {
        const email = emailInput?.value.trim();
        const otp   = document.getElementById('otp-input')?.value.trim();
        if (!email || !otp) { showToast('Enter the OTP code from your email.', 'error'); return; }

        verifyOtpBtn.disabled = true;
        verifyOtpBtn.textContent = '...';

        try {
            await API.otp.verify({ email, otp });
            unlockRegistration();
            // Remove the Ethereal banner if present
            document.getElementById('ethereal-banner')?.remove();
        } catch (err) {
            showToast(err.message || 'Invalid OTP. Please check and try again.', 'error');
        } finally {
            verifyOtpBtn.disabled = false;
            verifyOtpBtn.textContent = 'Verify';
        }
    });

    function unlockRegistration() {
        otpVerified = true;
        otpStep.classList.remove('visible');
        document.getElementById('email-verified-section').style.display = 'block';
        emailInput.readOnly = true;
        if (sendOtpBtn) sendOtpBtn.style.display = 'none';
        regGate?.classList.add('unlocked');
        showToast('✅ Email verified! Complete your registration below.', 'success');
    }

    // ── Ethereal Test Mode Banner ──────────────────────────────────────────
    function showEtherealBanner(previewUrl, smtpError) {
        // Remove any existing banner
        document.getElementById('ethereal-banner')?.remove();

        const banner = document.createElement('div');
        banner.id = 'ethereal-banner';
        banner.style.cssText = `
            background: rgba(99,102,241,0.12);
            border: 1px solid rgba(99,102,241,0.35);
            border-radius: 10px;
            padding: 1rem 1.25rem;
            margin-top: 0.75rem;
            font-size: 0.83rem;
            color: #cbd5e1;
            line-height: 1.6;
            animation: fadeIn 0.3s ease;
        `;
        const reasonLine = smtpError
            ? `<div style="color:#fbbf24;font-size:0.76rem;margin-bottom:0.4rem;">⚠️ ${smtpError}</div>`
            : '';
        banner.innerHTML = `
            <div style="display:flex;align-items:flex-start;gap:0.75rem;">
                <span style="font-size:1.3rem;">🧪</span>
                <div>
                    <strong style="color:#a78bfa;display:block;margin-bottom:0.3rem;">Test Mode — Ethereal Email</strong>
                    ${reasonLine}
                    Your OTP was sent to a <em>fake inbox</em> (not a real email).<br>
                    Click the link below to open and view the OTP email in your browser:
                    <a href="${previewUrl}" target="_blank" rel="noopener" style="
                        display:block; margin-top:0.6rem;
                        color:#60a5fa; word-break:break-all;
                        font-size:0.78rem; text-decoration:underline;
                    ">${previewUrl}</a>
                </div>
            </div>
        `;

        // Insert after the OTP input step
        const otpStepEl = document.getElementById('otp-step');
        otpStepEl?.insertAdjacentElement('afterend', banner);
    }

    // ── LOGIN ──────────────────────────────────────────────────────────────
    loginForm?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const email    = document.getElementById('login-email').value;
        const password = document.getElementById('login-password').value;
        const btn = document.getElementById('login-btn');
        btn.disabled = true; btn.textContent = 'Signing in...';

        try {
            const cred    = await auth.signInWithEmailAndPassword(email, password);
            const idToken = await cred.user.getIdToken();
            const data    = await API.auth.login({ idToken, password });

            localStorage.setItem('stocksense_token',       idToken);
            localStorage.setItem('stocksense_user',        JSON.stringify(data.user));
            localStorage.setItem('stocksense_businessId',  data.businessId);
            localStorage.setItem('stocksense_businessName',data.businessName || '');
            if (data.joinCode) localStorage.setItem('stocksense_joinCode', data.joinCode);

            // Refresh branding before redirect
            if (typeof refreshBranding === 'function') refreshBranding();

            window.location.href = 'dashboard.html';
        } catch (err) {
            showToast(err.message || 'Login failed', 'error');
            btn.disabled = false; btn.textContent = 'Sign In';
        }
    });

    // ── REGISTER ───────────────────────────────────────────────────────────
    registerForm?.addEventListener('submit', async (e) => {
        e.preventDefault();

        if (!otpVerified) {
            showToast('Please verify your email with OTP first.', 'error');
            return;
        }

        const name     = document.getElementById('reg-name').value.trim();
        const email    = document.getElementById('reg-email').value.trim();
        const password = document.getElementById('reg-password').value;
        const role     = document.getElementById('reg-role').value;
        const submitBtn = registerForm.querySelector('button[type="submit"]');
        submitBtn.disabled = true; submitBtn.textContent = 'Creating account...';

        if (!name) { showToast('Please enter your full name.', 'error'); submitBtn.disabled = false; submitBtn.textContent = 'Create Account'; return; }
        if (password.length < 6) { showToast('Password must be at least 6 characters.', 'error'); submitBtn.disabled = false; submitBtn.textContent = 'Create Account'; return; }

        let newlyCreatedUser = null;
        try {
            // Validate role-specific fields BEFORE creating the Firebase Auth user
            let rolePayload = {};
            if (role === 'Admin') {
                const businessName = document.getElementById('reg-business-name').value.trim();
                const adminCode    = document.getElementById('reg-admin-code').value.trim();
                if (!businessName) throw new Error('Please enter your Business Name.');
                if (!adminCode)    throw new Error('Please enter the Admin Secret Code.');
                rolePayload = { businessName, adminCode };
            } else {
                const joinCode = document.getElementById('reg-join-code').value.trim().toUpperCase();
                if (!joinCode) throw new Error('Please enter the Business Join Code from your Admin.');
                rolePayload = { joinCode };
            }

            let cred;
            try {
                cred = await auth.createUserWithEmailAndPassword(email, password);
                newlyCreatedUser = cred.user;
            } catch (fbErr) {
                if (fbErr.code === 'auth/email-already-in-use') {
                    // Recover accounts left in limbo from an earlier failed registration step
                    try {
                        cred = await auth.signInWithEmailAndPassword(email, password);
                    } catch (signInErr) {
                        throw new Error('This email already has a Firebase account. Use the same password to finish setup, or Sign In instead.');
                    }
                } else {
                    throw fbErr;
                }
            }

            const idToken = await cred.user.getIdToken();
            const payload = { idToken, name, email, password, role, ...rolePayload };

            const data = await API.auth.register(payload);

            localStorage.setItem('stocksense_token',        idToken);
            localStorage.setItem('stocksense_user',         JSON.stringify(data.user));
            localStorage.setItem('stocksense_businessId',   data.businessId);
            localStorage.setItem('stocksense_businessName', data.businessName || '');
            if (data.joinCode) localStorage.setItem('stocksense_joinCode', data.joinCode);

            // Show Join Code to new Admin
            if (role === 'Admin' && data.joinCode) {
                showToast(`✅ Business created! Your Join Code: ${data.joinCode}`, 'success');
                setTimeout(() => {
                    alert(`✅ Business Created!\n\nYour Business Join Code:\n\n🔑 ${data.joinCode}\n\nShare this with your Managers so they can join.`);
                    window.location.href = 'dashboard.html';
                }, 800);
                return;
            }

            window.location.href = 'dashboard.html';
        } catch (err) {
            // If backend registration failed right after creating a brand-new Auth user, roll it back cleanly
            if (newlyCreatedUser) {
                try { await newlyCreatedUser.delete(); } catch (_) {}
            }
            showToast(err.message || 'Registration failed', 'error');
            submitBtn.disabled = false; submitBtn.textContent = 'Create Account';
        }
    });
});
