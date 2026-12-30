// Start page: projects on this computer, open a data file or project, example.
import { UpdateNote } from './UpdateNote.tsx';
import { useEffect, useRef, useState } from 'react';
import { FolderOpen, Plus, FileUp, MoreHorizontal, BookOpen, Languages, Plug } from 'lucide-react';
import { api, fileBase64, type ProjectInfo } from './api.ts';
import { t, errText, getLang, setLang, useLang, L, fmtDate } from './i18n.ts';
import { Confirm, Menu, toast } from './ui.tsx';
import { AIDialog, Logo } from './dialogs.tsx';
import exampleEn from './images/example-en.png';
import exampleZh from './images/example-zh.png';
import { DesktopLink, ONLINE } from './online.tsx';

export function Home({ onOpen }: { onOpen: (id: string) => void }) {
  useLang();
  const [list, setList] = useState<ProjectInfo[] | null>(null);
  const [dialog, setDialog] = useState<null | 'ai' | { del: ProjectInfo }>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const refresh = () => api.list().then(setList, (e) => toast(errText(e), 'error'));
  useEffect(() => {
    void refresh();
  }, []);

  const create = () => api.create({ lang: getLang() }).then((r) => onOpen(r.id), (e) => toast(errText(e), 'error'));
  /** A data file dropped here starts a project with it. */
  const newFrom = async (f: File) => {
    try {
      const r = await api.readData(f.name, await fileBase64(f));
      const { id, rev } = await api.create({ name: f.name.replace(/\.[^.]+$/, ''), lang: getLang() });
      if (r.data) await api.change(id, { set: { data: r.data } }, rev);
      else toast(L('This file is a matrix. Import it again inside the project to give the sample size.', '这个文件是矩阵，请在项目里再导入一次并填写样本量。'), 'error');
      onOpen(id);
    } catch (e) {
      toast(errText(e), 'error');
    }
  };

  const importFile = async (f: File) => {
    try {
      if (!/\.semsmith$/i.test(f.name)) return void newFrom(f);
      onOpen((await api.importProject({ data: await fileBase64(f) })).id);
    } catch (e) {
      toast(errText(e), 'error');
    }
  };


  return (
    <div
      className="home"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const f = e.dataTransfer.files[0];
        if (f) void importFile(f);
      }}
    >
      <header className="home-top">
        <Logo />
        <span className="spacer" />
        {ONLINE ? <DesktopLink app="semsmith" className="btn ghost" size={14} /> : (<button type="button" className="btn ghost" onClick={() => setDialog('ai')}>
          <Plug size={14} /> {L('Connect AI', '连接 AI')}
        </button>)}
        <button type="button" className="btn ghost" title={L('Language', '语言')} onClick={() => setLang(getLang() === 'zh' ? 'en' : 'zh')}>
          <Languages size={14} /> {getLang() === 'zh' ? 'English' : '中文'}
        </button>
      </header>
      <main className={`home-main${list?.length === 0 ? ' first' : ''}`}>
        <div className="home-intro">
          <h1>{L('Structural equation models', '结构方程模型')}</h1>
          <p className="muted">{L('Open a data file, draw the diagram, and the estimates appear on the arrows. For factor analysis, path analysis and mediation. The numbers are tested against lavaan.', '打开数据，画路径图，估计值会直接显示在箭头上。可以做验证性因子分析、路径分析和中介。数值与 lavaan 对照测试过。')}</p>
          <div className="home-actions">
            <button type="button" className="btn primary" onClick={create}>
              <Plus size={14} /> {L('New project', '新建项目')}
            </button>
            <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
              <FileUp size={14} /> {L('Open data or project', '打开数据或项目')}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() =>
                api.example(getLang()).then(
                  (r) => onOpen(r.id),
                  (e) => toast(errText(e), 'error'),
                )
              }
            >
              <BookOpen size={14} /> {L('Try the example', '试试示例')}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".semsmith,.csv,.tsv,.xlsx,.sav,.zsav"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void importFile(f);
              }}
            />
          </div>
          <p className="muted small">{L('Excel, CSV and SPSS (.sav) files. You can also drop a file onto this window.', '支持 Excel、CSV 和 SPSS（.sav）。也可以把文件拖到这个窗口。')}</p>
        </div>
        {list?.length === 0 ? (
          <figure className="home-example">
            <button type="button" onClick={() => void api.example(getLang()).then((r) => onOpen(r.id), (e) => toast(errText(e), 'error'))}>
              <img src={getLang() === 'zh' ? exampleZh : exampleEn} width={1200} height={465} alt="" />
              <span>{getLang() === 'zh' ? '示例：课程 App 使用意愿，340 份问卷。点图片打开。' : 'Example: why students use a course app, 340 answers. Click to open it.'}</span>
            </button>
          </figure>
        ) : (
        <section className="home-list">
          <h2>{L('Projects', '项目')}</h2>
          {list === null ? (
            <p className="muted">{L('Loading…', '载入中…')}</p>
          ) : (
            <ul className="project-cards">
              {list.map((p) => (
                <li key={p.id} className="project-card">
                  <button type="button" className="project-open" onClick={() => onOpen(p.id)}>
                    <span className="project-name">{p.name}</span>
                    <span className="project-meta">
                      {L(`${p.models} model(s)`, `${p.models} 个模型`)} · {p.rows ? L(`${p.rows} rows, ${p.variables} variables`, `${p.rows} 行，${p.variables} 个变量`) : L('no data yet', '还没有数据')}
                    </span>
                    <span className="project-date">
                      {fmtDate(p.modified, true)}
                    </span>
                  </button>
                  <Menu
                    align="right"
                    trigger={(open) => (
                      <button type="button" className="icon-btn" aria-label={L('More', '更多')} title={L('More', '更多')} onClick={open}>
                        <MoreHorizontal size={15} />
                      </button>
                    )}
                    items={[
                      { label: L('Duplicate', '复制'), run: () => api.duplicate(p.id, getLang()).then(refresh, (e) => toast(errText(e), 'error')) },
                      { label: t('delete'), danger: true, run: () => setDialog({ del: p }) },
                    ]}
                  />
                </li>
              ))}
            </ul>
          )}
          {!ONLINE && (<button type="button" className="link small data-folder" onClick={() => api.openDataFolder()}>
            <FolderOpen size={12} /> {L('Open the projects folder', '打开项目文件夹')}
          </button>)}
        </section>
        )}
      </main>
      <footer className="update-foot">
        <UpdateNote app="Semsmith" />
      </footer>
      {dialog === 'ai' && <AIDialog onClose={() => setDialog(null)} />}
      {dialog && typeof dialog === 'object' && 'del' in dialog && (
        <Confirm
          title={L(`Delete “${dialog.del.name}”?`, `删除“${dialog.del.name}”？`)}
          body={ONLINE ? L('It is deleted from this browser and cannot be brought back.', '会从这个浏览器里删除，找不回来。') : L('The project moves to the .trash folder inside the projects folder, where it can be recovered.', '项目会移到项目文件夹里的 .trash 文件夹，可以找回。')}
          danger
          onClose={() => setDialog(null)}
          onConfirm={() => api.remove(dialog.del.id).then(refresh, (e) => toast(errText(e), 'error'))}
        />
      )}
    </div>
  );
}

