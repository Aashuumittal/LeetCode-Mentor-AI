// Controller for the full-screen code review modal (Task 3). Kept separate from
// content.js so the open/close/resize/ESC mechanics don't tangle with the mentor
// panel's own drag/resize/minimize logic — they're unrelated concerns.
const CodeReviewModal = {
  init: (shadow, { onOpen } = {}) => {
    const modal = shadow.getElementById('code-review-modal');
    const backdrop = shadow.getElementById('code-review-modal-backdrop');
    const closeBtn = shadow.getElementById('code-review-modal-close');
    const resizeHandle = shadow.getElementById('code-review-modal-resize-handle');
    const editorPane = shadow.querySelector('.code-review-modal-editor-pane');
    const body = shadow.querySelector('.code-review-modal-body');

    let hideTimeout = null;

    const onKeydown = (e) => {
      if (e.key === 'Escape') close();
    };

    const open = () => {
      if (hideTimeout) {
        clearTimeout(hideTimeout);
        hideTimeout = null;
      }
      modal.classList.remove('hidden');
      requestAnimationFrame(() => modal.classList.add('visible'));
      document.addEventListener('keydown', onKeydown, true);
      if (onOpen) onOpen();
    };

    const close = () => {
      modal.classList.remove('visible');
      document.removeEventListener('keydown', onKeydown, true);
      hideTimeout = setTimeout(() => {
        modal.classList.add('hidden');
        hideTimeout = null;
      }, 250);
    };

    closeBtn.addEventListener('click', close);
    backdrop.addEventListener('click', close);

    // Resizable split between the editor and report panes
    let isResizing = false;
    resizeHandle.addEventListener('mousedown', (e) => {
      isResizing = true;
      e.preventDefault();
    });
    document.addEventListener('mousemove', (e) => {
      if (!isResizing) return;
      const rect = body.getBoundingClientRect();
      let pct = ((e.clientX - rect.left) / rect.width) * 100;
      pct = Math.min(75, Math.max(25, pct));
      editorPane.style.flexBasis = pct + '%';
    });
    document.addEventListener('mouseup', () => {
      isResizing = false;
    });

    return { open, close };
  }
};
