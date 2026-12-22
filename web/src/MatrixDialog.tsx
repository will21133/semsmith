// A covariance or correlation matrix was opened: ask for what the file does not say.
import { useState } from 'react';
import type { CovData } from '../../core/model.ts';
import type { MatrixImport } from '../../app/importers.ts';
import { L, t } from './i18n.ts';
import { Modal, NumberInput } from './ui.tsx';

export type PendingMatrix = MatrixImport;

export function MatrixDialog({ source, matrix, onClose, onDone }: { source: string; matrix: MatrixImport; onClose: () => void; onDone: (d: CovData) => void }) {
  const [n, setN] = useState<number | null>(matrix.n ?? null);
  const done = () => n && onDone({ kind: 'cov', source, names: matrix.names, cov: matrix.cov, ...(matrix.means ? { means: matrix.means } : {}), n });
  return (
    <Modal
      title={matrix.correlation ? L('Correlation matrix', '相关矩阵') : L('Covariance matrix', '协方差矩阵')}
      onClose={onClose}
      sticky
      width={440}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('cancel')}
          </button>
          <button type="button" className="btn primary" disabled={!n || n < 3} onClick={done}>
            {L('Import', '导入')}
          </button>
        </>
      }
    >
      <p>{L(`${matrix.names.length} variables: ${matrix.names.slice(0, 12).join(', ')}${matrix.names.length > 12 ? ', …' : ''}`, `${matrix.names.length} 个变量：${matrix.names.slice(0, 12).join('、')}${matrix.names.length > 12 ? '……' : ''}`)}</p>
      <label className="row">
        <span className="row-label">{L('Sample size', '样本量')}</span>
        <span className="row-control">
          <NumberInput value={n} nullable min={3} live onChange={setN} placeholder="N" />
        </span>
      </label>
      {matrix.correlation && !matrix.hasSd && <p className="muted small">{L('No standard deviations were found (a row named “sd”). Use the standardised results; unstandardised ones refer to standardised variables.', '没有找到标准差（名为“sd”的行）。请使用标准化结果；非标准化结果对应的是标准化后的变量。')}</p>}
    </Modal>
  );
}
