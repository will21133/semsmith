// A page that fails must not take the whole program with it.
import { Component, type ReactNode } from 'react';
import { L } from './i18n.ts';

export class Boundary extends Component<{ children: ReactNode; onUndo?: () => void }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="empty-view">
        <h2>{L('This page could not be shown', '这个页面无法显示')}</h2>
        <p className="muted">{L('Your data are safe. Try again, or go to another page.', '数据没有丢失。可以重试，或切换到其他页面。')}</p>
        <p className="muted small">{this.state.error.message}</p>
        <button type="button" className="btn primary" onClick={() => (this.props.onUndo?.(), this.setState({ error: null }))}>
          {this.props.onUndo ? L('Undo the last change', '撤销上一步') : L('Try again', '重试')}
        </button>
      </div>
    );
  }
}
