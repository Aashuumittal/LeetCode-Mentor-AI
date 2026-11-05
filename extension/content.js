(function() {
  let rootElement = null;
  let shadow = null;
  let currentSlug = null;
  let activeAiController = null;
  let activeAiGeneration = 0; // Monotonically increasing token; guards against stale async writes from superseded requests (e.g. typewriter, company tags) reaching the DOM out of order.

  // Explicit user intent guards for ORDINARY window chrome, once the mentor is
  // already unlocked (post focus-session). Orthogonal to FocusSessionController's
  // state machine below, which governs whether the mentor is allowed to be open at
  // all — these two only matter after that gate has already opened. Deliberately
  // in-memory only (not chrome.storage): a real page refresh re-injects this
  // content script from scratch, which is exactly the "refresh restarts everything"
  // behavior this extension is supposed to have.
  let isUserClosed = false;
  let isUserMinimized = false;

  let codeReviewModalController = null;
  let focusSessionController = null;

  // App states
  let currentApproach = 'BRUTEFORCE'; // Default approach
  let problemProgressList = []; // Progress states of approaches for current problem
  let cachedRevisionQueue = { day3: [], day7: [] };
  let revisionQueueLoaded = false;

  // SPA navigation detector
  let lastUrl = window.location.href;
  setInterval(() => {
    if (window.location.href !== lastUrl) {
      lastUrl = window.location.href;
      handleUrlChange();
    }
  }, 1000);

  function handleUrlChange() {
    const slug = ScraperUtil.getProblemSlug();
    if (slug) {
      currentSlug = slug;
      // Fire-and-forget warm-up GET /actuator/health when problem page loads
      ApiBridge.request('/actuator/health', { method: 'GET' }).catch(() => {});
      if (rootElement) {
        updateProblemContext();
      } else {
        injectFloatingWindow();
      }
    } else {
      if (rootElement) {
        rootElement.style.display = 'none';
      }
    }
  }

  // Initialize
  handleUrlChange();

  // The extension icon opens a default_popup (see manifest.json), which means
  // chrome.action.onClicked never fires — the popup's "Reopen Mentor Panel"
  // button messages this content script directly instead.
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'reopenMentorPanel') {
      if (rootElement) {
        showMentorPanel();
        sendResponse({ success: true });
      } else {
        sendResponse({ success: false, message: 'Mentor panel is not available on this page.' });
      }
    }
  });

  async function injectFloatingWindow() {
    if (document.getElementById('leetcode-mentor-root')) return;

    rootElement = document.createElement('div');
    rootElement.id = 'leetcode-mentor-root';
    // Hidden until determineInitialFocusState() below decides what to show (auth
    // form or the locked focus card) — avoids a flash of unstyled/default content
    // while the HTML/CSS are still being fetched.
    rootElement.style.display = 'none';
    document.body.appendChild(rootElement);

    shadow = rootElement.attachShadow({ mode: 'open' });

    // Load HTML layout
    try {
      const htmlUrl = chrome.runtime.getURL('ui/floating-window.html');
      const response = await fetch(htmlUrl);
      const html = await response.text();
      
      const containerDiv = document.createElement('div');
      containerDiv.innerHTML = html;
      shadow.appendChild(containerDiv);

      // Load CSS styling
      const styleLink = document.createElement('link');
      styleLink.rel = 'stylesheet';
      styleLink.href = chrome.runtime.getURL('styles.css');
      shadow.appendChild(styleLink);

      // Initialize UI controls
      setupWindowControls();
      setupAuthHandlers();
      setupAppHandlers();

      codeReviewModalController = CodeReviewModal.init(shadow, {
        onOpen: () => {
          const textarea = shadow.getElementById('code-review-textarea');
          if (textarea && !textarea.value.trim()) {
            const code = getMonacoCode();
            if (code) textarea.value = code;
          }
        }
      });

      // Single source of truth for the whole auth -> focus-session -> unlocked
      // lifecycle (see ISSUE 7 in the request: NOT_AUTHENTICATED through
      // MENTOR_OPEN). Every gating decision below defers to this controller
      // instead of scattered booleans.
      focusSessionController = FocusSessionController.init(shadow, {
        onMentorOpen: () => {
          isUserClosed = false;
          isUserMinimized = false;
          if (rootElement) rootElement.style.display = 'block';
          switchDisplayView('view-console');
        },
        onHideRequested: () => {
          if (rootElement) rootElement.style.display = 'none';
        }
      });

      await determineInitialFocusState();
      await updateProblemContext();
    } catch (e) {
      console.error('Failed to load LeetCode Mentor floating window:', e);
      // Don't leave a half-initialized, permanently-invisible root behind — remove
      // it so the next SPA/poll tick can retry injectFloatingWindow() cleanly
      // instead of getting stuck with rootElement stuck at display:none forever.
      if (rootElement && rootElement.parentNode) {
        rootElement.parentNode.removeChild(rootElement);
      }
      rootElement = null;
      shadow = null;
    }
  }

  // Determines the FIRST state for a freshly-injected window: authenticated users
  // go straight into a brand-new focus session (locked); logged-out users see the
  // login/signup form. Called once per page load — NOT re-run on every SPA
  // navigation, so switching problems within the same page load never re-locks
  // an already-unlocked mentor (see updateProblemContext, which handles that case).
  async function determineInitialFocusState() {
    const tokens = await StorageUtil.getTokens();
    const user = await StorageUtil.getUser();

    if (tokens.accessToken && user) {
      await loadUserStatsAndRevisions();
      focusSessionController.startFocusSession();
    } else {
      focusSessionController.handleNotAuthenticated();
    }

    // Both branches above render something the user needs to see right away (the
    // locked focus card or the login form) — reveal the window now that it's
    // configured, rather than leaving it at the initial display:none forever.
    if (rootElement) rootElement.style.display = 'block';
  }

  // Restores the panel to visible. Used by the popup's "Reopen Mentor Panel"
  // button and after logout. Purely about raw on-page visibility — it never
  // touches FocusSessionController's state, so if a focus session is still locked,
  // this correctly reveals the (still-locked) focus card, not the full mentor.
  function showMentorPanel() {
    isUserClosed = false;
    isUserMinimized = false;
    if (rootElement) rootElement.style.display = 'block';
    if (shadow) {
      const container = shadow.querySelector('.mentor-window');
      const btnMin = shadow.getElementById('mentor-btn-minimize');
      if (container) container.classList.remove('minimized');
      if (btnMin) btnMin.innerText = '−';
    }
  }

  // Pure data refresh (streak, profile stats, revision queue) — safe to call any
  // time the user is known to be authenticated, independent of auth/focus state.
  async function loadUserStatsAndRevisions() {
    const user = await StorageUtil.getUser();
    if (!user) return;

    shadow.getElementById('stat-streak').innerText = (user.currentStreak || 0) + ' 🔥';

    try {
      const resJson = await UserApi.getMe();
      if (resJson.success && resJson.data) {
        const data = resJson.data;
        shadow.getElementById('stat-streak').innerText = (data.currentStreak || 0) + ' 🔥';
        user.currentStreak = data.currentStreak;
        user.totalSolved = data.totalSolved;
        user.totalHintsUsed = data.totalHintsUsed;
        await StorageUtil.setUser(user);
      }
    } catch (err) {
      console.error('Failed to sync user profile stats:', err);
    }

    await loadRevisionQueue();
  }

  function setupWindowControls() {
    const container = shadow.querySelector('.mentor-window');
    const dragHandle = shadow.getElementById('mentor-drag-handle');
    const resizeHandle = shadow.getElementById('mentor-resize-se');
    const btnMin = shadow.getElementById('mentor-btn-minimize');
    const btnClose = shadow.getElementById('mentor-btn-close');

    // Drag-and-drop
    let isDragging = false;
    let startX, startY, initialLeft, initialTop;

    dragHandle.addEventListener('mousedown', (e) => {
      isDragging = true;
      startX = e.clientX;
      startY = e.clientY;
      initialLeft = container.offsetLeft;
      initialTop = container.offsetTop;
      e.preventDefault();
    });

    document.addEventListener('mousemove', (e) => {
      if (!isDragging) return;
      const deltaX = e.clientX - startX;
      const deltaY = e.clientY - startY;
      container.style.left = `${initialLeft + deltaX}px`;
      container.style.top = `${initialTop + deltaY}px`;
      container.style.right = 'auto';
    });

    document.addEventListener('mouseup', () => {
      isDragging = false;
    });

    // Focus-mode card has no top-bar (hidden), so its brand row doubles as the drag handle
    const focusModeBrand = shadow.querySelector('.focus-mode-brand');
    if (focusModeBrand) {
      focusModeBrand.addEventListener('mousedown', (e) => {
        if (e.target.closest('#focus-mode-hide-btn')) return;
        isDragging = true;
        startX = e.clientX;
        startY = e.clientY;
        initialLeft = container.offsetLeft;
        initialTop = container.offsetTop;
        e.preventDefault();
      });
    }

    // Resize
    let isResizing = false;
    let startWidth, startHeight;

    resizeHandle.addEventListener('mousedown', (e) => {
      isResizing = true;
      startX = e.clientX;
      startY = e.clientY;
      startWidth = container.offsetWidth;
      startHeight = container.offsetHeight;
      e.preventDefault();
      e.stopPropagation();
    });

    document.addEventListener('mousemove', (e) => {
      if (!isResizing) return;
      const newWidth = startWidth + (e.clientX - startX);
      const newHeight = startHeight + (e.clientY - startY);
      container.style.width = `${newWidth}px`;
      container.style.height = `${newHeight}px`;
    });

    document.addEventListener('mouseup', () => {
      isResizing = false;
    });

    // Minimize / Toggle
    btnMin.addEventListener('click', () => {
      container.classList.toggle('minimized');
      isUserMinimized = container.classList.contains('minimized');
      btnMin.innerText = isUserMinimized ? '➕' : '−';
    });

    // Close
    btnClose.addEventListener('click', () => {
      isUserClosed = true;
      rootElement.style.display = 'none';
    });
  }

  function setupAuthHandlers() {
    const tabLogin = shadow.getElementById('auth-tab-login-btn');
    const tabRegister = shadow.getElementById('auth-tab-register-btn');
    const formLogin = shadow.getElementById('mentor-login-form');
    const formRegister = shadow.getElementById('mentor-register-form');

    // Switch Auth Tabs
    tabLogin.addEventListener('click', () => {
      tabLogin.classList.add('active');
      tabRegister.classList.remove('active');
      formLogin.classList.add('active');
      formRegister.classList.remove('active');
    });

    tabRegister.addEventListener('click', () => {
      tabRegister.classList.add('active');
      tabLogin.classList.remove('active');
      formRegister.classList.add('active');
      formLogin.classList.remove('active');
    });

    // Login Form Submit
    formLogin.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = shadow.getElementById('login-email').value;
      const password = shadow.getElementById('login-password').value;
      const errorMsg = shadow.getElementById('login-error');
      errorMsg.innerText = '';

      focusSessionController.beginAuthentication();
      const res = await AuthApi.login(email, password);
      if (res.success) {
        // ISSUE 6: immediately after a successful login, minimize into a fresh
        // 15-minute focus session — the timer must never start before this point.
        await loadUserStatsAndRevisions();
        focusSessionController.startFocusSession();
        await updateProblemContext();
      } else {
        focusSessionController.handleAuthFailure();
        errorMsg.innerText = res.message || 'Login failed.';
      }
    });

    // Register Form Submit
    formRegister.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = shadow.getElementById('reg-name').value;
      const email = shadow.getElementById('reg-email').value;
      const password = shadow.getElementById('reg-password').value;
      const preferredLanguage = shadow.getElementById('reg-language').value;
      const errorMsg = shadow.getElementById('reg-error');
      errorMsg.innerText = '';

      focusSessionController.beginAuthentication();
      const res = await AuthApi.register(name, email, password, preferredLanguage);
      if (res.success) {
        await loadUserStatsAndRevisions();
        focusSessionController.startFocusSession();
        await updateProblemContext();
      } else {
        focusSessionController.handleAuthFailure();
        errorMsg.innerText = res.message || 'Registration failed.';
      }
    });
  }

  function setupAppHandlers() {
    // Tree sections headers
    const headerSolve = shadow.getElementById('section-solve').querySelector('.tree-header');
    const headerRevise = shadow.getElementById('section-revise').querySelector('.tree-header');
    const tabCodeReview = shadow.getElementById('section-review').querySelector('.tree-header');

    const contentSolve = shadow.getElementById('solve-content');
    const contentRevise = shadow.getElementById('revise-content');

    headerSolve.addEventListener('click', () => {
      const isActive = contentSolve.classList.toggle('active');
      headerSolve.querySelector('.section-arrow').innerText = isActive ? '▲' : '▼';
      if (isActive) {
        contentRevise.classList.remove('active');
        headerRevise.querySelector('.section-arrow').innerText = '▼';
        // Select active approach by default when expanding Solve
        handleApproachSwitch(currentApproach, shadow.getElementById('btn-approach-' + currentApproach.toLowerCase()));
      }
    });

    headerRevise.addEventListener('click', () => {
      const isActive = contentRevise.classList.toggle('active');
      headerRevise.querySelector('.section-arrow').innerText = isActive ? '▲' : '▼';
      if (isActive) {
        contentSolve.classList.remove('active');
        headerSolve.querySelector('.section-arrow').innerText = '▼';
        // Select 3rd day revision item by default when expanding Revise
        const day3Btn = shadow.getElementById('btn-revise-day3');
        selectItem(day3Btn);
        switchDisplayView('view-revision');
        shadow.getElementById('revision-view-title').innerText = '3rd Day Revision Queue';
        renderRevisionView('DAY_3');
      }
    });

    tabCodeReview.addEventListener('click', () => {
      // Collapse accordion content
      contentSolve.classList.remove('active');
      headerSolve.querySelector('.section-arrow').innerText = '▼';
      contentRevise.classList.remove('active');
      headerRevise.querySelector('.section-arrow').innerText = '▼';

      // Mark code review tab header active
      shadow.querySelectorAll('.item').forEach(item => item.classList.remove('active'));
      shadow.querySelectorAll('.tree-header').forEach(header => header.classList.remove('active'));
      tabCodeReview.classList.add('active');

      switchDisplayView('view-code-review');
    });

    // Opens the full-screen code review modal (editor autofill happens on open — see
    // CodeReviewModal.init's onOpen callback — so it only fills an empty textarea and
    // never clobbers code the user already customized).
    shadow.getElementById('btn-open-code-review-modal').addEventListener('click', () => {
      if (codeReviewModalController) codeReviewModalController.open();
    });

    // Solve Items clicks
    shadow.getElementById('btn-ai-explain').addEventListener('click', () => {
      selectItem(shadow.getElementById('btn-ai-explain'));
      switchDisplayView('view-console');
      triggerAiHint('EXPLAIN');
    });

    shadow.getElementById('btn-approach-bruteforce').addEventListener('click', (e) => {
      handleApproachSwitch('BRUTEFORCE', e.currentTarget);
    });

    shadow.getElementById('btn-approach-optimized').addEventListener('click', (e) => {
      handleApproachSwitch('OPTIMIZED', e.currentTarget);
    });

    shadow.getElementById('btn-approach-optimal').addEventListener('click', (e) => {
      handleApproachSwitch('OPTIMAL', e.currentTarget);
    });

    // Revise Items clicks
    shadow.getElementById('btn-revise-day3').addEventListener('click', (e) => {
      selectItem(e.currentTarget);
      switchDisplayView('view-revision');
      shadow.getElementById('revision-view-title').innerText = '3rd Day Revision Queue';
      renderRevisionView('DAY_3');
    });

    shadow.getElementById('btn-revise-day7').addEventListener('click', (e) => {
      selectItem(e.currentTarget);
      switchDisplayView('view-revision');
      shadow.getElementById('revision-view-title').innerText = '7th Day Revision Queue';
      renderRevisionView('DAY_7');
    });

    // Logout
    shadow.getElementById('btn-profile-logout').addEventListener('click', async () => {
      await AuthApi.logout();
      focusSessionController.handleNotAuthenticated();
      showMentorPanel();
    });

    // Reset Progress (user stays authenticated/unlocked throughout — this only
    // refreshes stats, it never touches the focus-session state machine)
    shadow.getElementById('btn-profile-reset').addEventListener('click', async () => {
      if (confirm('Are you absolutely sure you want to reset all progress? This will erase your streaks, revision queues, and problem logs forever.')) {
        try {
          const resJson = await UserApi.resetProgress();
          if (resJson.success) {
            alert('All progress cleared successfully.');
            await loadUserStatsAndRevisions();
            await updateProblemContext();
          } else {
            alert('Reset failed: ' + resJson.message);
          }
        } catch (err) {
          alert('Network error while resetting progress.');
        }
      }
    });

    // Dock buttons listeners
    shadow.getElementById('btn-dock-hint1').addEventListener('click', () => triggerAiHint('HINT_1'));
    shadow.getElementById('btn-dock-hint2').addEventListener('click', () => triggerAiHint('HINT_2'));
    shadow.getElementById('btn-dock-hint3').addEventListener('click', () => triggerAiHint('HINT_3'));
    shadow.getElementById('btn-dock-hint4').addEventListener('click', () => triggerAiHint('HINT_4'));
    shadow.getElementById('btn-dock-solution').addEventListener('click', () => triggerAiHint('SOLUTION'));
    shadow.getElementById('btn-mark-solved-sidebar').addEventListener('click', triggerMarkSolved);

    // Clear output
    shadow.getElementById('btn-clear-output').addEventListener('click', () => {
      shadow.getElementById('ai-output-box').innerHTML = 'Console cleared.';
    });

    // AI provider selector has been removed

    // Code Review Action
    shadow.getElementById('btn-run-code-review').addEventListener('click', triggerCodeReview);
    
    shadow.getElementById('btn-clear-review-output').addEventListener('click', () => {
      shadow.getElementById('code-review-output-box').innerHTML = 'Review report cleared.';
    });

    // Sidebar Slide Toggle
    const sidebarWrapper = shadow.getElementById('sidebar-wrapper');
    const t = shadow.getElementById('toggle');
    t.addEventListener('click', () => {
      const closed = sidebarWrapper.classList.toggle('closed');
      t.innerHTML = closed ? '❯' : '❮';
    });

    // Event delegation for copying code blocks inside Shadow DOM
    shadow.addEventListener('click', (e) => {
      const copyBtn = e.target.closest('.code-block-copy-btn');
      if (copyBtn) {
        const codeContainer = copyBtn.closest('.code-block-container');
        if (codeContainer) {
          const preElement = codeContainer.querySelector('pre');
          if (preElement) {
            const codeText = preElement.innerText;
            navigator.clipboard.writeText(codeText).then(() => {
              copyBtn.textContent = 'Copied!';
              copyBtn.classList.add('copied');
              setTimeout(() => {
                copyBtn.textContent = 'Copy';
                copyBtn.classList.remove('copied');
              }, 2000);
            }).catch(err => {
              console.error('Failed to copy code: ', err);
            });
          }
        }
      }
    });
  }

  function selectItem(clickedItemEl) {
    shadow.querySelectorAll('.item').forEach(item => item.classList.remove('active'));
    shadow.querySelectorAll('.tree-header').forEach(header => header.classList.remove('active'));
    clickedItemEl.classList.add('active');
  }

  function switchDisplayView(viewId) {
    shadow.querySelectorAll('.display-view').forEach(view => {
      view.classList.remove('active');
    });
    shadow.getElementById(viewId).classList.add('active');
    
    // Refresh dock visibility
    refreshBottomDock();
  }

  function handleApproachSwitch(approach, btnEl) {
    currentApproach = approach;
    selectItem(btnEl);
    switchDisplayView('view-console');
    refreshBottomDock();

    const outputBox = shadow.getElementById('ai-output-box');
    const existing = problemProgressList.find(p => p.approach === approach);
    const label = approach === 'BRUTEFORCE' ? 'Brute Force' : approach === 'OPTIMIZED' ? 'Optimised' : 'Optimal';
    
    if (existing && existing.hintsUnlocked > 0) {
      let msg = `<h3>${label} Approach</h3><p>Approach selected. You have unlocked up to Hint ${existing.hintsUnlocked}. Click the active buttons below to re-view the hints.</p>`;
      if (existing.solutionViewed) {
        msg += `<p>You have also viewed the full Solution for this approach.</p>`;
      }
      outputBox.innerHTML = msg;
    } else {
      outputBox.innerHTML = `<h3>${label} Approach</h3><p>Approach selected. Click <strong>Hint 1</strong> in the dock at the bottom to receive conceptual guidance.</p>`;
    }
  }

  // Refreshes problem-specific display only (title, difficulty, progress). Deliberately
  // has no opinion on auth or focus-session state — see determineInitialFocusState for
  // that. Called on every SPA navigation to a new problem, so switching problems within
  // an already-unlocked session never re-locks the mentor or re-shows the login form.
  async function updateProblemContext() {
    const problem = ScraperUtil.scrapeAll();
    shadow.getElementById('current-problem-title').innerText = problem.problemTitle || 'LeetCode Problem';
    
    const diffBadge = shadow.getElementById('current-problem-difficulty');
    diffBadge.innerText = problem.difficulty || 'MEDIUM';
    diffBadge.className = 'badge ' + (problem.difficulty ? problem.difficulty.toLowerCase() : 'medium');

    // Reset approach back to default
    currentApproach = 'BRUTEFORCE';
    selectItem(shadow.getElementById('btn-approach-bruteforce'));

    // Fetch the new progress list
    if (currentSlug) {
      const res = await ProgressApi.getProgress(currentSlug);
      if (res.success && res.data) {
        problemProgressList = res.data;
      } else {
        problemProgressList = [];
      }
    }

    switchDisplayView('view-console');
    refreshBottomDock();

    const outputBox = shadow.getElementById('ai-output-box');
    outputBox.innerHTML = `<h3>Welcome to LeetCode Mentor!</h3><p>Select "Explain Question" or one of the approaches from the sidebar menu to begin.</p>`;
  }

  function refreshBottomDock() {
    const isSolveActive = shadow.getElementById('view-console').classList.contains('active');
    const dock = shadow.getElementById('dock');
    if (!isSolveActive) {
      dock.classList.add('hidden');
      return;
    }
    dock.classList.remove('hidden');

    const progress = problemProgressList.find(p => p.approach === currentApproach) || {
      hintsUnlocked: 0,
      solutionViewed: false,
      isSolved: false
    };

    const hintsUnlocked = progress.hintsUnlocked || 0;
    const solutionViewed = progress.solutionViewed || false;
    const isSolved = progress.isSolved || false;

    const btnHint1 = shadow.getElementById('btn-dock-hint1');
    const btnHint2 = shadow.getElementById('btn-dock-hint2');
    const btnHint3 = shadow.getElementById('btn-dock-hint3');
    const btnHint4 = shadow.getElementById('btn-dock-hint4');
    const btnSolution = shadow.getElementById('btn-dock-solution');
    const btnSolved = shadow.getElementById('btn-mark-solved-sidebar');

    // Reset actives
    [btnHint1, btnHint2, btnHint3, btnHint4, btnSolution].forEach(btn => btn.classList.remove('active'));

    // Enable/disable locks
    btnHint1.disabled = false;
    btnHint1.className = 'dock-btn enabled';

    btnHint2.disabled = (hintsUnlocked < 1);
    updateLockStatus(btnHint2, hintsUnlocked >= 1, 'Hint 2');

    btnHint3.disabled = (hintsUnlocked < 2);
    updateLockStatus(btnHint3, hintsUnlocked >= 2, 'Hint 3');

    btnHint4.disabled = (hintsUnlocked < 3);
    updateLockStatus(btnHint4, hintsUnlocked >= 3, 'Hint 4');

    btnSolution.disabled = (hintsUnlocked < 4);
    updateLockStatus(btnSolution, hintsUnlocked >= 4 || solutionViewed, 'Solution');

    // solved styling
    if (isSolved) {
      btnSolved.classList.add('solved');
      btnSolved.innerHTML = `<span class="solve-action-icon">🎉</span> SOLVED`;
    } else {
      btnSolved.classList.remove('solved');
      btnSolved.innerHTML = `<span class="solve-action-icon">🏆</span> MARK AS SOLVED`;
    }
  }

  function updateLockStatus(btn, unlocked, label) {
    const icon = label === 'Solution' ? '✔️' : '💡';
    btn.innerHTML = `<span class="dock-btn-icon">${icon}</span> ${label}`;
    
    if (unlocked) {
      btn.className = 'dock-btn enabled';
    } else {
      btn.className = 'dock-btn';
      const lockSpan = document.createElement('span');
      lockSpan.className = 'lock-text';
      lockSpan.innerText = ' 🔒';
      btn.appendChild(lockSpan);
    }
  }

  function isNearBottom(el, threshold = 80) {
    return el.scrollHeight - el.scrollTop - el.clientHeight < threshold;
  }

  function loadingMessageFor(contentType) {
    if (contentType === 'EXPLAIN') return 'Breaking down the problem with you…';
    if (contentType === 'SOLUTION') return 'Preparing the full solution walkthrough…';
    if (contentType === 'REVISION') return 'Compressing this into a flash-card…';
    if (contentType.startsWith('HINT_')) return 'Thinking through a nudge in the right direction…';
    return 'Generating answer…';
  }

  let hintCounts = { 'HINT_1': 1, 'HINT_2': 2, 'HINT_3': 3, 'HINT_4': 4 };
  async function triggerAiHint(contentType) {
    if (activeAiController) {
      activeAiController.abort();
    }
    activeAiController = new AbortController();
    const currentController = activeAiController;
    const myGeneration = ++activeAiGeneration; // Every new request gets a unique, increasing token; only the latest one is allowed to touch the DOM.

    const isStale = () => currentController.signal.aborted || myGeneration !== activeAiGeneration;

    const problem = ScraperUtil.scrapeAll();
    const approach = currentApproach;

    const user = await StorageUtil.getUser();
    const language = user ? user.preferredLanguage : 'JAVA';

    if (isStale()) return;

    const outputBox = shadow.getElementById('ai-output-box');
    outputBox.style.opacity = '1';
    outputBox.innerHTML = `<span class="pulse-text">${loadingMessageFor(contentType)}</span>`;

    // Highlight active dock button
    shadow.querySelectorAll('.dock-btn').forEach(btn => btn.classList.remove('active'));
    
    if (contentType.startsWith('HINT_')) {
      const num = contentType.split('_')[1];
      shadow.getElementById('btn-dock-hint' + num).classList.add('active');
    } else if (contentType === 'SOLUTION') {
      shadow.getElementById('btn-dock-solution').classList.add('active');
    } else if (contentType === 'EXPLAIN') {
      selectItem(shadow.getElementById('btn-ai-explain'));
    }

    // Company Tags Integration
    if (contentType === 'EXPLAIN') {
      const companyTagsContainer = shadow.getElementById('company-tags-container');
      if (companyTagsContainer) {
        companyTagsContainer.innerHTML = '<span class="pulse-text" style="font-size: 11px;">Loading company data...</span>';
        companyTagsContainer.classList.remove('hidden');
        
        CompanyApi.getFrequenciesForProblem(
            problem.problemTitle,
            problem.problemSlug,
            problem.problemDescription
          )
          .then(res => {
            if (isStale()) return; // A newer request superseded this one; never write stale company tags.
            if (res && res.success && res.data && res.data.length > 0) {
              const companiesList = res.data.map(item => ({
                companyName: item.company,
                frequency: item.frequency
              }));
              companyTagsContainer.innerHTML = `
                <div class="company-tags-title">Target Companies:</div>
                <div class="company-tags-list">
                  ${companiesList.map(c => `
                    <span class="company-tag ${c.companyName.toLowerCase()}">
                      ${c.companyName} - Asked ${c.frequency}+ times
                    </span>
                  `).join('')}
                </div>
              `;
            } else {
              companyTagsContainer.innerHTML = `
                <div class="company-tags-title">Target Companies:</div>
                <div class="company-tags-list">
                  <span style="font-size:11px;opacity:0.6;">No company data available for this problem.</span>
                </div>
              `;
            }
          })
          .catch(err => {
            if (isStale()) return;
            console.error('Error fetching company tags:', err);
            companyTagsContainer.innerHTML = `
              <div class="company-tags-title">Target Companies:</div>
              <div class="company-tags-list">
                <span style="font-size:11px;opacity:0.6;">Could not load company data.</span>
              </div>
            `;
          });
      }
    } else {
      const companyTagsContainer = shadow.getElementById('company-tags-container');
      if (companyTagsContainer) {
        companyTagsContainer.classList.add('hidden');
        companyTagsContainer.innerHTML = '';
      }
    }

    const req = {
      problemSlug: problem.problemSlug,
      problemTitle: problem.problemTitle,
      problemDescription: problem.problemDescription,
      approach: approach,
      contentType: contentType,
      language: language
    };

    let buffer = '';
    let renderScheduled = false;
    let userScrolledUp = false;

    const scrollListener = () => {
      userScrolledUp = !isNearBottom(outputBox);
    };
    outputBox.addEventListener('scroll', scrollListener);

    // Re-parses the WHOLE growing buffer as markdown on every chunk (throttled to once
    // per animation frame) so headings/code/lists/tables are styled continuously instead
    // of flashing from plain text to formatted at the very end.
    const scheduleRender = () => {
      if (renderScheduled) return;
      renderScheduled = true;
      requestAnimationFrame(() => {
        renderScheduled = false;
        if (isStale()) return;
        outputBox.innerHTML = MarkdownRenderer.format(buffer) + '<span class="stream-cursor">▍</span>';
        if (!userScrolledUp) outputBox.scrollTop = outputBox.scrollHeight;
      });
    };

    const finalizeProgress = async () => {
      if (contentType.startsWith('HINT_') || contentType === 'SOLUTION' || contentType === 'EXPLAIN') {
        const isHint = contentType.startsWith('HINT_');
        const num = isHint ? hintCounts[contentType] : 0;

        const prevProgress = problemProgressList.find(p => p.approach === approach) || {};
        const prevHintsUnlocked = prevProgress.hintsUnlocked || 0;
        const prevSolutionViewed = prevProgress.solutionViewed || false;
        const prevQuestionExplained = prevProgress.questionExplained || false;

        const updatedHintsUnlocked = Math.max(prevHintsUnlocked, num);
        const updatedSolutionViewed = prevSolutionViewed || (contentType === 'SOLUTION');
        const updatedQuestionExplained = prevQuestionExplained || (contentType === 'EXPLAIN');

        const progressRes = await ProgressApi.updateProgress(
          problem.problemSlug,
          approach,
          updatedHintsUnlocked,
          updatedSolutionViewed,
          updatedQuestionExplained
        );

        if (isStale()) return;

        if (progressRes.success && progressRes.data) {
          const idx = problemProgressList.findIndex(p => p.approach === approach);
          if (idx !== -1) {
            problemProgressList[idx] = progressRes.data;
          } else {
            problemProgressList.push(progressRes.data);
          }
          refreshBottomDock();
        }
      }
    };

    await new Promise((resolve) => {
      AiApi.generateStream(req, {
        signal: currentController.signal,
        onChunk: (text) => {
          if (isStale()) return;
          buffer += text;
          scheduleRender();
        },
        onDone: async () => {
          outputBox.removeEventListener('scroll', scrollListener);
          if (activeAiController === currentController) {
            activeAiController = null;
          }
          if (isStale()) {
            resolve();
            return;
          }
          outputBox.innerHTML = MarkdownRenderer.format(buffer);
          if (!userScrolledUp) outputBox.scrollTop = outputBox.scrollHeight;

          await finalizeProgress();
          resolve();
        },
        onError: (message) => {
          outputBox.removeEventListener('scroll', scrollListener);
          if (activeAiController === currentController) {
            activeAiController = null;
          }
          if (!isStale()) {
            outputBox.innerHTML = `<span class="auth-error-msg">${message || 'Unable to generate answer right now. Please try again.'}</span>`;
          }
          resolve();
        }
      });
    });
  }

  function getMonacoCode() {
    const editorEl = document.querySelector('.monaco-editor');
    if (editorEl) {
      const textarea = editorEl.querySelector('textarea.textarea');
      if (textarea && textarea.value) return textarea.value;
    }

    const lines = Array.from(document.querySelectorAll('.view-lines .view-line'));
    if (lines.length > 0) {
      return lines.map(line => line.textContent).join('\n');
    }
    return null;
  }

  function getScrapedLanguage() {
    const langBtn = document.querySelector('button[id^="lang-select"]') || document.querySelector('.lang-select-btn');
    if (langBtn) {
      const text = langBtn.innerText.trim().toUpperCase();
      // Order matters: 'JAVASCRIPT' contains the substring 'JAVA', so the
      // JAVASCRIPT/CPP checks must run before the JAVA check or every
      // JavaScript user gets misdetected as JAVA.
      if (text.includes('JAVASCRIPT') || text === 'JS') return 'JAVASCRIPT';
      if (text.includes('C++') || text.includes('CPP')) return 'CPP';
      if (text.includes('PYTHON')) return 'PYTHON';
      if (text.includes('JAVA')) return 'JAVA';
    }
    return 'JAVA';
  }

  async function triggerCodeReview() {
    const code = shadow.getElementById('code-review-textarea').value.trim();
    if (!code) {
      alert('Please type or paste some code snippet in the textarea first!');
      return;
    }

    if (activeAiController) {
      activeAiController.abort();
    }
    activeAiController = new AbortController();
    const currentController = activeAiController;

    const lang = getScrapedLanguage();
    const problem = ScraperUtil.scrapeAll();

    const outputBox = shadow.getElementById('code-review-output-box');
    outputBox.innerHTML = '';
    outputBox.innerHTML = '<span class="pulse-text">AI is performing a detailed Code Review...</span>';

    try {
      const res = await ReviewApi.reviewCode(code, lang, problem.problemSlug, currentController.signal);
      
      if (currentController.signal.aborted) {
        return;
      }
      if (activeAiController === currentController) {
        activeAiController = null;
      }

      if (res.success && res.data) {
        const d = res.data;
        const asList = (items, emptyMsg) => (items && items.length > 0)
          ? items.map(i => `- ${i}`).join('\n')
          : `- ${emptyMsg}`;

        let formattedReview = `### Code Review Report\n\n`;

        if (typeof d.score === 'number') {
          formattedReview += `#### Score\n${d.score} / 10\n\n`;
        }
        if (d.finalVerdict) {
          formattedReview += `#### Final Verdict\n${d.finalVerdict}\n\n`;
        }
        if (d.correctness) {
          formattedReview += `#### Correctness\n${d.correctness}\n\n`;
        }
        if (d.interviewFeedback) {
          formattedReview += `#### Interview Feedback\n${d.interviewFeedback}\n\n`;
        }

        formattedReview += `#### Complexity Analysis\n`;
        formattedReview += `- **Time Complexity:** Current: \`${d.timeComplexity.current}\` | Optimized: \`${d.timeComplexity.optimized}\`\n`;
        formattedReview += `  *Explanation:* ${d.timeComplexity.explanation}\n`;
        formattedReview += `- **Space Complexity:** Current: \`${d.spaceComplexity.current}\` | Optimized: \`${d.spaceComplexity.optimized}\`\n`;
        formattedReview += `  *Explanation:* ${d.spaceComplexity.explanation}\n\n`;

        if (d.syntaxIssues && d.syntaxIssues.length > 0) {
          formattedReview += `#### Syntax Issues\n`;
          d.syntaxIssues.forEach(issue => {
            formattedReview += `- **Line ${issue.line}:** ${issue.issue}\n  *Fix:* \`${issue.fix}\`\n`;
          });
          formattedReview += `\n`;
        } else {
          formattedReview += `#### Syntax Issues\n- No syntax issues detected.\n\n`;
        }

        if (d.logicIssues && d.logicIssues.length > 0) {
          formattedReview += `#### Logic Issues\n`;
          d.logicIssues.forEach(issue => {
            formattedReview += `- ${issue.description}\n  *Suggestion:* ${issue.suggestion}\n`;
          });
          formattedReview += `\n`;
        } else {
          formattedReview += `#### Logic Issues\n- No logic issues detected.\n\n`;
        }

        formattedReview += `#### Edge Cases Missed\n${asList(d.edgeCasesMissed, 'No missed edge cases detected.')}\n\n`;
        formattedReview += `#### Potential Bugs\n${asList(d.potentialBugs, 'No potential bugs detected.')}\n\n`;

        if (d.readability) formattedReview += `#### Readability\n${d.readability}\n\n`;
        if (d.variableNaming) formattedReview += `#### Variable Naming\n${d.variableNaming}\n\n`;
        if (d.modularity) formattedReview += `#### Modularity\n${d.modularity}\n\n`;

        if (d.optimizations && d.optimizations.length > 0) {
          formattedReview += `#### Performance Optimizations\n`;
          d.optimizations.forEach(opt => {
            formattedReview += `- ${opt.description}\n  \`\`\`${lang.toLowerCase()}\n${opt.improvedCode}\n  \`\`\`\n`;
          });
          formattedReview += `\n`;
        } else {
          formattedReview += `#### Performance Optimizations\n- No optimizations suggested.\n\n`;
        }

        formattedReview += `#### Suggested Improvements\n${asList(d.suggestedImprovements, 'No further improvements suggested.')}\n\n`;
        formattedReview += `#### Best Practices\n${asList(d.bestPractices, 'No additional best-practice notes.')}\n\n`;

        if (d.alternativeSolution) {
          formattedReview += `#### Alternative Better Solution\n${d.alternativeSolution}\n\n`;
        }

        if (d.betterApproach && d.betterApproach.description) {
          formattedReview += `#### Architectural Recommendation\n`;
          formattedReview += `**Description:** ${d.betterApproach.description}\n`;
          formattedReview += `**Illustration/Example:** ${d.betterApproach.example}\n`;
        }

        if (currentController.signal.aborted) {
          return;
        }
        outputBox.innerHTML = MarkdownRenderer.format(formattedReview);
      } else {
        outputBox.innerHTML = `<span class="auth-error-msg">Review failed: ${res.message || 'Verification Error'}</span>`;
      }
    } catch (err) {
      if (activeAiController === currentController) {
        activeAiController = null;
      }
      if (err.name !== 'AbortError' && !currentController.signal.aborted) {
        outputBox.innerHTML = `<span class="auth-error-msg">Review failed: ${err.message}</span>`;
      }
    }
  }

  async function triggerMarkSolved() {
    const problem = ScraperUtil.scrapeAll();
    const approach = currentApproach;
    const lang = getScrapedLanguage();

    const outputBox = shadow.getElementById('ai-output-box');
    outputBox.innerHTML = '<span class="pulse-text">Saving solution logs...</span>';

    // Find local progress details
    const approachProgress = problemProgressList.find(p => p.approach === approach);
    let hintsUsed = 0;
    let solutionViewed = false;

    if (approachProgress) {
      hintsUsed = approachProgress.hintsUnlocked || 0;
      solutionViewed = approachProgress.solutionViewed || false;
    }

    const res = await ProgressApi.solveProblem(
      problem.problemSlug,
      problem.difficulty,
      lang,
      approach,
      hintsUsed,
      solutionViewed
    );

    if (res.success) {
      // Show congrats overlay
      const congratsOverlay = shadow.getElementById('congrats-overlay');
      const streakValueEl = shadow.getElementById('congrats-streak-value');
      const streak = (res.data && res.data.currentStreak) || 0;
      
      if (congratsOverlay && streakValueEl) {
        streakValueEl.innerText = streak + ' Day' + (streak === 1 ? '' : 's');
        congratsOverlay.classList.remove('hidden');
        // Trigger CSS transition
        setTimeout(() => {
          congratsOverlay.classList.add('visible');
        }, 50);

        // Auto fade out after 4 seconds
        setTimeout(() => {
          congratsOverlay.classList.remove('visible');
          setTimeout(async () => {
            congratsOverlay.classList.add('hidden');
            // Update local profile view
            await loadUserStatsAndRevisions();
            await updateProblemContext();
          }, 500); // Wait for fade transition
        }, 4000);
      } else {
        // Fallback if overlay elements are missing
        await loadUserStatsAndRevisions();
        await updateProblemContext();
      }
    } else {
      outputBox.innerHTML = `<span class="auth-error-msg">Could not log solved state: ${res.message}</span>`;
    }
  }

  async function loadRevisionQueue() {
    const res = await RevisionApi.getQueue();
    if (res.success && res.data) {
      cachedRevisionQueue = res.data;
    } else {
      cachedRevisionQueue = { day3: [], day7: [] };
    }
    revisionQueueLoaded = true;
    await updatePendingNotifications();
  }

  async function updatePendingNotifications() {
    const res = await RevisionApi.getPendingStatus();
    if (res.success && res.data) {
      const day3Pending = res.data.day3HasPending;
      const day7Pending = res.data.day7HasPending;

      shadow.getElementById('dot-revise-day3').style.display = day3Pending ? 'inline-block' : 'none';
      shadow.getElementById('dot-revise-day7').style.display = day7Pending ? 'inline-block' : 'none';
      shadow.getElementById('dot-revise-header').style.display = (day3Pending || day7Pending) ? 'inline-block' : 'none';
    }
  }

  function renderRevisionView(revisionType) {
    const listEl = shadow.getElementById('revision-items-list');
    const items = revisionType === 'DAY_3' ? cachedRevisionQueue.day3 : cachedRevisionQueue.day7;

    if (!revisionQueueLoaded) {
      listEl.innerHTML = Array(3).fill(
        '<div class="revision-card-skeleton"><div class="skeleton-line"></div><div class="skeleton-line"></div></div>'
      ).join('');
      return;
    }

    if (!items || items.length === 0) {
      listEl.innerHTML = '<p class="empty-msg">No revisions due in this queue.</p>';
      return;
    }

    listEl.innerHTML = '';
    items.forEach(item => {
      const card = document.createElement('div');
      card.className = 'revision-card';

      // Clickable title: opens the problem on LeetCode in a new tab, leaving this
      // panel (and its scroll position) completely untouched. tabindex/role/keydown
      // make it keyboard-operable too, since a plain <span> isn't focusable by default.
      const title = document.createElement('span');
      title.className = 'revision-card-slug revision-card-slug-link';
      title.innerText = item.problemSlug.replace(/-/g, ' ').toUpperCase();
      title.title = 'Open ' + item.problemSlug + ' on LeetCode';
      title.setAttribute('role', 'link');
      title.setAttribute('tabindex', '0');
      const openProblem = () => window.open(`https://leetcode.com/problems/${item.problemSlug}/`, '_blank');
      title.addEventListener('click', openProblem);
      title.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openProblem();
        }
      });

      const row = document.createElement('div');
      row.className = 'revision-card-row';

      const diffBadge = document.createElement('span');
      diffBadge.className = 'badge ' + item.difficulty.toLowerCase();
      diffBadge.innerText = item.difficulty;

      const actions = document.createElement('div');
      actions.className = 'revision-card-actions';

      const viewCardBtn = document.createElement('button');
      viewCardBtn.className = 'revision-card-btn revision-card-btn-secondary';
      viewCardBtn.innerText = 'View Card';

      const completeBtn = document.createElement('button');
      completeBtn.className = 'revision-card-btn';
      completeBtn.innerText = 'Complete';
      completeBtn.addEventListener('click', async () => {
        completeBtn.disabled = true;
        completeBtn.innerText = '...';
        const ok = await RevisionApi.complete(item.id);
        if (ok.success) {
          card.remove();
          await loadRevisionQueue();
          renderRevisionView(revisionType);
        } else {
          completeBtn.disabled = false;
          completeBtn.innerText = 'Complete';
        }
      });

      const detail = document.createElement('div');
      detail.className = 'revision-card-detail hidden';
      let loaded = false;

      viewCardBtn.addEventListener('click', async () => {
        const isHidden = detail.classList.toggle('hidden');
        viewCardBtn.innerText = isHidden ? 'View Card' : 'Hide Card';
        if (isHidden || loaded) return;

        detail.innerHTML = '<span class="pulse-text">Compressing this into a flash-card…</span>';
        const readableTitle = item.problemSlug.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
        const res = await AiApi.generate({
          problemSlug: item.problemSlug,
          problemTitle: readableTitle,
          problemDescription: 'Description not scraped from this context — rely on general knowledge of this well-known LeetCode problem.',
          approach: 'BRUTEFORCE',
          contentType: 'REVISION',
          language: 'JAVA'
        });

        if (res.success && res.data && res.data.content) {
          detail.innerHTML = MarkdownRenderer.format(res.data.content);
          loaded = true;
        } else {
          detail.innerHTML = '<span class="auth-error-msg">Could not load the revision card. Try again.</span>';
        }
      });

      actions.appendChild(viewCardBtn);
      actions.appendChild(completeBtn);
      row.appendChild(diffBadge);
      row.appendChild(actions);
      card.appendChild(title);
      card.appendChild(row);
      card.appendChild(detail);
      listEl.appendChild(card);
    });
  }

})();
