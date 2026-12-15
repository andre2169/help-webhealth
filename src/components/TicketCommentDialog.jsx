import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Save, Trash2, X } from "lucide-react";
import { COMMENT_LIMIT } from "../utils/comments";

export default function TicketCommentDialog({ item, mode, busy, error, returnFocusRef, onClose, onConfirm }) {
  const dialog = useRef(null);
  const input = useRef(null);
  const cancel = useRef(null);
  const [content, setContent] = useState(item.content || "");
  const deleting = mode === "delete";

  useEffect(() => {
    const previousFocus = document.activeElement;
    const fallbackFocus = returnFocusRef.current;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.current.showModal();
    (input.current || cancel.current)?.focus();
    return () => {
      document.body.style.overflow = overflow;
      const target = previousFocus?.isConnected ? previousFocus : fallbackFocus;
      target?.focus({ preventScroll: true });
    };
  }, [returnFocusRef]);

  return createPortal(
    <dialog ref={dialog} className="catalog-dialog comment-action-dialog" aria-modal="true"
      aria-labelledby="comment-action-dialog-title" aria-describedby="comment-action-description"
      aria-busy={busy} onCancel={event => {
        event.preventDefault();
        if (!busy) onClose();
      }} onClick={event => {
        if (busy || event.target !== event.currentTarget) return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
      }}>
      <form onSubmit={event => { event.preventDefault(); if (!busy) onConfirm(content); }}>
        <header>
          <h3 id="comment-action-dialog-title">{deleting ? "Excluir comentário" : "Editar comentário"}</h3>
          <button type="button" className="catalog-dialog-close" title="Fechar" aria-label="Fechar"
            disabled={busy} onClick={onClose}><X size={20} /></button>
        </header>
        <div className="catalog-dialog-body">
          {deleting ? (
            <>
              <blockquote className="comment-delete-preview">{item.content}</blockquote>
              <p id="comment-action-description">O texto deixará de aparecer na conversa. O histórico manterá a indicação de comentário removido. Essa ação não pode ser desfeita nesta tela.</p>
            </>
          ) : (
            <>
              <label htmlFor="edit-comment-content">Conteúdo do comentário</label>
              <textarea ref={input} id="edit-comment-content" rows={4} value={content}
                maxLength={COMMENT_LIMIT} disabled={busy} required
                aria-describedby={`edit-comment-counter comment-action-description${error ? " comment-action-error" : ""}`}
                aria-invalid={Boolean(error)} onChange={event => setContent(event.target.value)} />
              <p id="edit-comment-counter" className={`comment-dialog-counter${content.length >= COMMENT_LIMIT * 0.9 ? " is-warning" : ""}`}>
                {content.length}/{COMMENT_LIMIT}
              </p>
              <p id="comment-action-description">A data de envio será preservada e o comentário ficará identificado como editado.</p>
            </>
          )}
          {error && <p id="comment-action-error" className="error" role="alert">{error}</p>}
        </div>
        <footer>
          <button ref={cancel} type="button" className="secondary" disabled={busy} onClick={onClose}>Cancelar</button>
          <button type="submit" className={deleting ? "catalog-delete-button" : ""}
            disabled={busy || (!deleting && (!content.trim() || content.trim() === (item.content || "").trim()))}>
            {deleting ? <Trash2 size={17} /> : <Save size={17} />}
            {busy ? (deleting ? "Excluindo..." : "Salvando...") : deleting ? "Excluir comentário" : "Salvar alterações"}
          </button>
        </footer>
      </form>
    </dialog>, document.body,
  );
}
