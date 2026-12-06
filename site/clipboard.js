// Copy only in response to an explicit user action.
export function selectText(node) {
  try {
    const range=document.createRange();
    range.selectNodeContents(node);
    const selection=window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  } catch {}
}

export async function copyText(value, root=document.body) {
  if (!value) return false;
  // The modern API needs a secure context and may be restricted by the webview.
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {}
  const previous=document.activeElement;
  const input=document.createElement('textarea');
  input.value=value;
  input.readOnly=true;
  input.style.cssText='position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;font-size:16px;';
  root.append(input);
  try {
    input.focus({preventScroll:true});
    input.select();
    input.setSelectionRange(0,value.length);
    return Boolean(document.execCommand('copy'));
  } catch {
    return false;
  } finally {
    input.remove();
    if (previous instanceof HTMLElement) previous.focus({preventScroll:true});
  }
}
