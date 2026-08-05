// Renders AI mentor markdown into styled HTML cards. Used both for the final
// response and, during streaming, re-run against the whole growing buffer on
// every chunk — so it has to render sensibly on incomplete/partial markdown,
// not just a finished document.
const MarkdownRenderer = {
  highlightCode: (code, lang) => {
    if (!code) return '';

    let escaped = code
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

    const tokenTypes = [];

    // Multi-line comments
    escaped = escaped.replace(/(\/\*[\s\S]*?\*\/)/g, (match) => {
      tokenTypes.push({ type: 'comment', value: match });
      return `__TOKEN_${tokenTypes.length - 1}__`;
    });
    // Single line comments
    escaped = escaped.replace(/(\/\/.*|#.*)/g, (match) => {
      tokenTypes.push({ type: 'comment', value: match });
      return `__TOKEN_${tokenTypes.length - 1}__`;
    });

    // Strings
    escaped = escaped.replace(/(".*?"|'.*?'|`.*?`)/g, (match) => {
      tokenTypes.push({ type: 'string', value: match });
      return `__TOKEN_${tokenTypes.length - 1}__`;
    });

    // Keywords
    const keywords = /\b(class|public|private|protected|static|final|void|int|double|float|long|boolean|char|byte|short|return|if|else|for|while|do|switch|case|break|continue|new|interface|extends|implements|import|package|try|catch|finally|throw|throws|const|var|let|function|def|self|elif|in|is|not|and|or|lambda|None|True|False|unsigned|struct|template|typename)\b/g;
    escaped = escaped.replace(keywords, '<span class="code-keyword">$1</span>');

    // Numbers
    escaped = escaped.replace(/\b(\d+)\b/g, '<span class="code-number">$1</span>');

    // Restore comments and strings
    for (let i = 0; i < tokenTypes.length; i++) {
      const token = tokenTypes[i];
      const cssClass = token.type === 'comment' ? 'code-comment' : 'code-string';
      escaped = escaped.replace(`__TOKEN_${i}__`, `<span class="${cssClass}">${token.value}</span>`);
    }

    return escaped;
  },

  format: (text) => {
    if (!text) return '';
    let escaped = text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

    // While streaming, the buffer can end mid-code-block (an opened ``` with no
    // closing fence yet). Render it as an in-progress-but-styled code block instead
    // of falling through as raw, unstyled text until the real closing fence arrives —
    // this synthetic close only affects this render pass, never the underlying buffer.
    const fenceCount = (escaped.match(/```/g) || []).length;
    if (fenceCount % 2 !== 0) {
      escaped = escaped + '\n```';
    }

    // 1. Extract and preprocess code blocks to prevent splitting
    const codeBlocks = [];
    escaped = escaped.replace(/```(\w*)\n([\s\S]*?)```/g, (match, lang, code) => {
      const idx = codeBlocks.length;
      const language = lang || 'Code';
      const highlightedCode = MarkdownRenderer.highlightCode(code.trim(), language.toLowerCase());
      codeBlocks.push(`
        <div class="code-block-container">
          <div class="code-block-header">
            <span class="code-block-lang">${language.toUpperCase()}</span>
            <button class="code-block-copy-btn">Copy</button>
          </div>
          <pre><code class="language-${language}">${highlightedCode}</code></pre>
        </div>
      `);
      return `__CODE_BLOCK_PLACEHOLDER_${idx}__`;
    });

    // Helper to format block content (inline code, bold, lists, steps, tables, etc.)
    function formatBlockContent(blockText) {
      let content = blockText;

      // Inline code
      content = content.replace(/`([^`\n]+)`/g, '<code>$1</code>');

      // Bold
      content = content.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

      // Italic (single asterisk/underscore, avoiding already-consumed bold markers)
      content = content.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
      content = content.replace(/(^|[^_])_([^_\n]+)_(?!_)/g, '$1<em>$2</em>');

      // Blockquotes
      content = content.replace(/^&gt;\s?(.*)$/gim, '<blockquote>$1</blockquote>');
      content = content.replace(/<\/blockquote>\s*\n?<blockquote>/g, '\n');

      // Complexity Cards
      content = content.replace(/(?:^|\n)(?:[-*\s]*)(?:\*\*|###)?Time Complexity(?:\*\*|:)?\s*`?([^`\n]+)`?[\s\S]{0,150}?(?:[-*\s]*)(?:\*\*|###)?Space Complexity(?:\*\*|:)?\s*`?([^`\n]+)`?/gi, (match, timeVal, spaceVal) => {
        return `
          <div class="complexity-container">
            <div class="complexity-card">
              <span class="complexity-title">Time Complexity</span>
              <span class="complexity-value">${timeVal.trim()}</span>
            </div>
            <div class="complexity-card">
              <span class="complexity-title">Space Complexity</span>
              <span class="complexity-value">${spaceVal.trim()}</span>
            </div>
          </div>
        `;
      });

      // Custom Step containers
      content = content.replace(/^Step (\d+)[:\-][ \t]*(.*$)/gim, (match, stepNum, stepDesc) => {
        return `<div class="step-container">
          <span class="step-badge">Step ${stepNum}</span>
          <span class="step-desc">${stepDesc}</span>
        </div>`;
      });

      // Unordered lists
      content = content.replace(/^\s*[-*]\s+(.*$)/gim, '<li class="ul-li">$1</li>');
      content = content.replace(/(<li class="ul-li">.*<\/li>)/gim, '<ul>$1</ul>');
      content = content.replace(/<\/ul>\s*<ul>/g, '');

      // Ordered lists
      content = content.replace(/^\s*(\d+)\.\s+(.*$)/gim, '<li class="ol-li">$2</li>');
      content = content.replace(/(<li class="ol-li">.*<\/li>)/gim, '<ol>$1</ol>');
      content = content.replace(/<\/ol>\s*<ol>/g, '');

      // Tables
      let lines = content.split('\n');
      let inTable = false;
      let tableHtml = '';
      let formattedLines = [];
      for (let i = 0; i < lines.length; i++) {
        let line = lines[i].trim();
        if (line.startsWith('|')) {
          if (!inTable) {
            inTable = true;
            tableHtml = '<div class="table-container"><table>';
          }
          if (line.match(/^\|[\s-|-]*\|$/)) {
            continue;
          }
          let cols = line.split('|').map(c => c.trim()).filter((c, idx, arr) => idx > 0 && idx < arr.length - 1);
          tableHtml += '<tr>';
          for (let col of cols) {
            if (tableHtml.match(/<tr>/g).length === 1) {
              tableHtml += `<th>${col}</th>`;
            } else {
              tableHtml += `<td>${col}</td>`;
            }
          }
          tableHtml += '</tr>';
        } else {
          if (inTable) {
            inTable = false;
            tableHtml += '</table></div>';
            formattedLines.push(tableHtml);
            tableHtml = '';
          }
          formattedLines.push(lines[i]);
        }
      }
      if (inTable) {
        tableHtml += '</table></div>';
        formattedLines.push(tableHtml);
      }
      content = formattedLines.join('\n');

      // Paragraphs
      let paragraphs = content.split(/\n\n+/);
      content = paragraphs.map(p => {
        p = p.trim();
        if (!p) return '';
        if (p.startsWith('<pre') || p.startsWith('<h') || p.startsWith('<ul') || p.startsWith('<ol') || p.startsWith('<div') || p.startsWith('<blockquote') || p.startsWith('__CODE_BLOCK_PLACEHOLDER_')) {
          return p;
        }
        return `<p>${p}</p>`;
      }).join('\n');

      // Line breaks
      content = content.replace(/\n/g, '<br>');
      content = content.replace(/<br><div/g, '<div').replace(/<\/div><br>/g, '</div>');
      content = content.replace(/<br><pre/g, '<pre').replace(/<\/pre><br>/g, '</pre>');
      content = content.replace(/<br><ul/g, '<ul').replace(/<\/ul><br>/g, '</ul>');
      content = content.replace(/<br><ol/g, '<ol').replace(/<\/ol><br>/g, '</ol>');
      content = content.replace(/<br><blockquote/g, '<blockquote').replace(/<\/blockquote><br>/g, '</blockquote>');

      return content;
    }

    // Now split by markdown headings to form Cards
    const parts = escaped.split(/^(?=#{1,4}\s+)/gm);
    let outputHtml = '';

    for (let part of parts) {
      part = part.trim();
      if (!part) continue;

      const headingMatch = part.match(/^(#{1,4})\s+(.*$)/m);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const rawTitle = headingMatch[2].trim();
        const contentStartIndex = headingMatch[0].length;
        const rawContent = part.substring(contentStartIndex).trim();

        const formattedContent = formatBlockContent(rawContent);

        if (level <= 2) {
          outputHtml += `
            <div class="ai-card main-card">
              <div class="ai-card-header main-header">${rawTitle}</div>
              <div class="ai-card-content">${formattedContent}</div>
            </div>
          `;
        } else {
          outputHtml += `
            <div class="ai-card">
              <div class="ai-card-header">${rawTitle}</div>
              <div class="ai-card-content">${formattedContent}</div>
            </div>
          `;
        }
      } else {
        const formattedContent = formatBlockContent(part);
        outputHtml += `
          <div class="ai-card intro-card">
            <div class="ai-card-content">${formattedContent}</div>
          </div>
        `;
      }
    }

    // Restore Code Blocks
    outputHtml = outputHtml.replace(/__CODE_BLOCK_PLACEHOLDER_(\d+)__/g, (match, idx) => {
      return codeBlocks[parseInt(idx)];
    });

    return outputHtml;
  }
};
