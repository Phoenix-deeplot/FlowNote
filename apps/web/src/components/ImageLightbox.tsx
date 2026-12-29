export function ImageLightbox({
  url,
  onClose,
}: {
  url: string | null;
  onClose: () => void;
}) {
  if (!url) return null;

  const fileName = url.split('/').pop() || 'flownote-image.png';

  return (
    <div className="lightbox-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="图片预览">
      <div className="lightbox-stage" onClick={(e) => e.stopPropagation()}>
        <img src={url} alt={fileName} />
      </div>
      <div className="lightbox-bar" onClick={(e) => e.stopPropagation()}>
        <a href={url} download={fileName} className="lightbox-btn primary">
          ⬇ 保存原图
        </a>
        <button type="button" className="lightbox-btn" onClick={onClose}>
          关闭
        </button>
      </div>
    </div>
  );
}
