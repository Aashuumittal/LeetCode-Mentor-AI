// Single source of truth for the mentor's gating lifecycle. Replaces the old
// standalone focusTimer.js popup — the timer is no longer a second floating
// window, it's a mode of the SAME .mentor-window, driven entirely by this state
// machine. Every UI transition (auth panel, locked focus card, open mentor) is a
// pure function of `state`; nothing else should toggle those elements directly.
const FocusSessionState = Object.freeze({
  NOT_AUTHENTICATED: 'NOT_AUTHENTICATED',
  AUTHENTICATING: 'AUTHENTICATING',
  FOCUS_SESSION_ACTIVE: 'FOCUS_SESSION_ACTIVE',
  FOCUS_SESSION_COMPLETED: 'FOCUS_SESSION_COMPLETED',
  MENTOR_AVAILABLE: 'MENTOR_AVAILABLE',
  MENTOR_OPEN: 'MENTOR_OPEN'
});

const FocusSessionController = {
  init: (shadow, { onMentorOpen, onHideRequested } = {}) => {
    const mentorWindow = shadow.querySelector('.mentor-window');
    const authPanel = shadow.getElementById('mentor-auth-panel');
    const card = shadow.getElementById('focus-mode-card');
    const timerEl = shadow.getElementById('focus-mode-timer');
    const endBtn = shadow.getElementById('focus-mode-end-btn');
    const hideBtn = shadow.getElementById('focus-mode-hide-btn');

    const SESSION_SECONDS = 15 * 60;
    const COMPLETION_PAUSE_MS = 700; // brief "session complete" beat before auto-expanding

    let state = FocusSessionState.NOT_AUTHENTICATED;
    let remaining = 0;
    let intervalId = null;

    // Locked = no manual path to MENTOR_OPEN exists; only the timer hitting zero or
    // End Session (both funnel through completeSession()) can move past this.
    function isLocked() {
      return state === FocusSessionState.FOCUS_SESSION_ACTIVE
          || state === FocusSessionState.FOCUS_SESSION_COMPLETED;
    }

    function render() {
      mentorWindow.classList.toggle('focus-mode', isLocked());
      card.classList.toggle('completed', state === FocusSessionState.FOCUS_SESSION_COMPLETED);
      authPanel.style.display =
        (state === FocusSessionState.NOT_AUTHENTICATED || state === FocusSessionState.AUTHENTICATING)
          ? 'flex'
          : 'none';
    }

    function stopTimer() {
      if (intervalId) {
        clearInterval(intervalId);
        intervalId = null;
      }
    }

    function updateDisplay() {
      const clamped = Math.max(0, remaining);
      const mins = String(Math.floor(clamped / 60)).padStart(2, '0');
      const secs = String(clamped % 60).padStart(2, '0');
      timerEl.textContent = `${mins}:${secs}`;
    }

    function pulse() {
      timerEl.classList.remove('pulse');
      void timerEl.offsetWidth; // force reflow so the animation can restart
      timerEl.classList.add('pulse');
    }

    function tick() {
      remaining -= 1;
      updateDisplay();
      if (remaining <= 0) {
        completeSession();
        return;
      }
      if (remaining % 60 === 0) pulse();
    }

    // The ONLY path from FOCUS_SESSION_ACTIVE onward — reached by the timer hitting
    // zero or the End Session button, nothing else.
    function completeSession() {
      if (state !== FocusSessionState.FOCUS_SESSION_ACTIVE) return;
      stopTimer();
      state = FocusSessionState.FOCUS_SESSION_COMPLETED;
      render();

      setTimeout(() => {
        state = FocusSessionState.MENTOR_AVAILABLE;
        state = FocusSessionState.MENTOR_OPEN;
        render();
        if (onMentorOpen) onMentorOpen();
      }, COMPLETION_PAUSE_MS);
    }

    endBtn.addEventListener('click', completeSession);
    hideBtn.addEventListener('click', () => {
      // Hides the widget from view WITHOUT touching the session — the timer keeps
      // running in the background and the mentor stays locked. There is deliberately
      // no other way to "close" a focus session early.
      if (onHideRequested) onHideRequested();
    });

    render();

    return {
      getState: () => state,
      isLocked,

      handleNotAuthenticated: () => {
        stopTimer();
        state = FocusSessionState.NOT_AUTHENTICATED;
        render();
      },

      beginAuthentication: () => {
        state = FocusSessionState.AUTHENTICATING;
        render();
      },

      handleAuthFailure: () => {
        state = FocusSessionState.NOT_AUTHENTICATED;
        render();
      },

      // Always starts a brand-new 15-minute session — called once per page load for an
      // already-authenticated user, and once right after a successful login/register.
      // Deliberately never resumes a partial timer (not even across a refresh).
      startFocusSession: () => {
        stopTimer();
        remaining = SESSION_SECONDS;
        state = FocusSessionState.FOCUS_SESSION_ACTIVE;
        updateDisplay();
        render();
        intervalId = setInterval(tick, 1000);
      }
    };
  }
};
