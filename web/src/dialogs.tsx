// Connect an AI assistant (MCP), logo, saved-file toast, copy block.
import { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import { api, type Info, type Saved } from './api.ts';
import { t, errText } from './i18n.ts';
import { Modal, toast } from './ui.tsx';

export function Logo({ small }: { small?: boolean }) {
  return (
    <span className={`logo${small ? ' small' : ''}`}>
      <svg width={small ? 18 : 22} height={small ? 18 : 22} viewBox="0 0 32 32" aria-hidden>
        <rect x="1" y="1" width="30" height="30" rx="7" fill="#8f3f2a" />
        <ellipse cx="11" cy="16" rx="6" ry="5" fill="none" stroke="#fbeee6" strokeWidth="2" />
        <rect x="21.5" y="7" width="6" height="5" rx="1" fill="#f3c178" />
        <rect x="21.5" y="20" width="6" height="5" rx="1" fill="#f3c178" />
        <path d="M16.5 14 L21 10.5 M16.5 18 L21 21.5" stroke="#fbeee6" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
      {!small && <span className="logo-text">Semsmith</span>}
    </span>
  );
}

export function savedToast(r: Saved) {
  toast(t('savedTo', { name: r.name }), 'info', { label: t('showInFolder'), run: () => void api.reveal(r.path) });
}

export function CopyBlock({ text }: { text: string }) {
  const copy = () => {
    const done = () => toast(t('copied'));
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(done, () => toast(t('copyFailed'), 'error'));
    else toast(t('copyFailed'), 'error');
  };
  return (
    <div className="code">
      <pre>{text}</pre>
      <button type="button" className="icon-btn" title={t('copy')} aria-label={t('copy')} onClick={copy}>
        <Copy size={13} />
      </button>
    </div>
  );
}

export function AIDialog({ onClose }: { onClose: () => void }) {
  const [info, setInfo] = useState<Info | null>(null);
  useEffect(() => {
    api.info().then(setInfo, (e) => toast(errText(e), 'error'));
  }, []);
  const json = info ? JSON.stringify({ mcpServers: { semsmith: { command: info.mcp.command, args: info.mcp.args, env: info.mcp.env } } }, null, 2) : '';
  const q = (s: string) => (/[\s"'\\]/.test(s) ? `"${s.replace(/(["\\])/g, '\\$1')}"` : s);
  const cli = info ? `claude mcp add semsmith ${Object.entries(info.mcp.env).map(([k, v]) => `-e ${k}=${q(v)}`).join(' ')} -- ${[info.mcp.command, ...info.mcp.args].map(q).join(' ')}` : '';
  return (
    <Modal title={t('aiTitle')} onClose={onClose} width={660}>
      <p>{t('aiIntro')}</p>
      <p className="muted small">{t('aiPrivacy')}</p>
      {info && (
        <>
          <h3>{t('claudeDesktop')}</h3>
          <p className="muted small">{t('claudeDesktopHint')}</p>
          <CopyBlock text={json} />
          <h3>{t('claudeCode')}</h3>
          <CopyBlock text={cli} />
          <h3>{t('tryAsking')}</h3>
          <p className="quote">{t('aiExample1')}</p>
          <p className="quote">{t('aiExample2')}</p>
        </>
      )}
    </Modal>
  );
}

