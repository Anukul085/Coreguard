import { useState } from 'react';
import { Check, Copy, Download, X } from 'lucide-react';

interface PostmortemModalProps {
  incidentId: string;
  markdown: string;
  onClose: () => void;
}

export function PostmortemModal({ incidentId, markdown, onClose }: PostmortemModalProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(markdown);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownload = () => {
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${incidentId}-postmortem.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={`Postmortem ${incidentId}`}>
      <div className="modal-card">
        <div className="card-header" style={{ padding: '14px 16px', borderBottom: '1px solid var(--border)' }}>
          <strong style={{ fontSize: 14 }}>Automated Postmortem Report — {incidentId}</strong>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn" onClick={handleCopy}>
              {copied ? <Check size={13} color="#10b981" /> : <Copy size={13} />}
              {copied ? 'Copied' : 'Copy Markdown'}
            </button>
            <button className="btn btn-primary" onClick={handleDownload}>
              <Download size={13} />
              Download .md
            </button>
            <button className="btn" onClick={onClose} aria-label="Close modal">
              <X size={14} />
            </button>
          </div>
        </div>
        <div className="modal-body">
          <pre className="markdown-pre">{markdown}</pre>
        </div>
      </div>
    </div>
  );
}
