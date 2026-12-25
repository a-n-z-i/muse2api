import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Field, Input, Spinner, Tab, TabList, Tooltip } from '@fluentui/react-components';
import { Check, Copy, Download, Eye, EyeOff, KeyRound, Link2, RefreshCw, ShieldCheck, Terminal, Trash2 } from 'lucide-react';
import { api, desktop } from '../lib/bridge';
import type { ApiKeyInfo, AppInfo } from '../lib/types';
import { copyText, maskKey } from '../lib/format';
import { ConfirmDialog, PageHeader, PageLoader, Panel } from '../components/ui';
import { useNotify } from '../components/ToastProvider';

const ENDPOINTS = [
  { method: 'POST', path: '/v1/chat/completions', desc: 'OpenAI 兼容对话（支持 SSE 流式）' },
  { method: 'POST', path: '/v1/responses', desc: '新版 Responses API 兼容' },
  { method: 'POST', path: '/v1/messages', desc: 'Anthropic Messages（纯文本）' },
  { method: 'POST', path: '/v1/images/generations', desc: '文生图 / 异步图片' },
  { method: 'POST', path: '/v1/images/edits', desc: '参考图编辑 / 多图融合' },
  { method: 'POST', path: '/v1/videos', desc: '创建视频或视频编辑任务' },
  { method: 'GET', path: '/v1/videos/{id}', desc: '轮询视频任务状态与结果' },
  { method: 'GET', path: '/v1/videos/{id}/content', desc: '读取视频二进制内容' },
  { method: 'GET', path: '/v1/media/{name}', desc: '访问已生成的媒体文件' },
  { method: 'GET', path: '/v1/models', desc: '列出可用模型' },
];

export function IntegrationPage({ info }: { info: AppInfo | null }) {
  const notify = useNotify();
  const qc = useQueryClient();
  const [reveal, setReveal] = useState(false);
  const [lang, setLang] = useState<'curl' | 'python' | 'node'>('curl');
  const [copied, setCopied] = useState<string | null>(null);
  const [rotateOpen, setRotateOpen] = useState(false);
  const [rotating, setRotating] = useState(false);

  const keyQ = useQuery({ queryKey: ['apikey'], queryFn: () => api<ApiKeyInfo>('/admin/apikey'), staleTime: 30000 });
  if (keyQ.isLoading && !keyQ.data) return <PageLoader label="正在读取本地接入信息…" />;
  const apiKey = keyQ.data?.api_key || '';
  const baseV1 = info?.isDemo ? 'http://127.0.0.1:18610/v1' : `${info?.backendBase || 'http://127.0.0.1:18610'}/v1`;

  const code = lang === 'curl'
    ? `curl "${baseV1}/chat/completions" \\\n  -H "Authorization: Bearer $MUSE2API_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d '{\n    "model": "muse-spark",\n    "messages": [{"role": "user", "content": "你好，介绍一下你自己"}],\n    "stream": false\n  }'`
    : lang === 'python'
      ? `import os, requests\n\nresp = requests.post(\n    "${baseV1}/chat/completions",\n    headers={"Authorization": f"Bearer {os.environ['MUSE2API_KEY']}"},\n    json={\n        "model": "muse-spark",\n        "messages": [{"role": "user", "content": "你好，介绍一下你自己"}],\n        "stream": False,\n    },\n    timeout=300,\n)\nresp.raise_for_status()\nprint(resp.json()["choices"][0]["message"]["content"])`
      : `const resp = await fetch("${baseV1}/chat/completions", {\n  method: "POST",\n  headers: {\n    "Authorization": \`Bearer \${process.env.MUSE2API_KEY}\`,\n    "Content-Type": "application/json",\n  },\n  body: JSON.stringify({\n    model: "muse-spark",\n    messages: [{ role: "user", content: "你好，介绍一下你自己" }],\n    stream: false,\n  }),\n});\nconst data = await resp.json();\nconsole.log(data.choices[0].message.content);`;

  async function copy(text: string, tag: string, label: string) {
    const ok = await copyText(text);
    if (ok) { setCopied(tag); window.setTimeout(() => setCopied((cur) => (cur === tag ? null : cur)), 1800); notify(`${label}已复制到剪贴板`, 'success'); }
    else notify('复制失败，请手动选择文本复制', 'error');
  }

  async function rotateKey() {
    setRotating(true);
    try {
      const res = await api<any>('/admin/apikey/rotate', { method: 'POST' });
      notify('已生成新的 API Key，旧密钥立即失效', 'success', '请同步更新下游调用方使用的密钥');
      setRotateOpen(false);
      setReveal(false);
      await qc.invalidateQueries({ queryKey: ['apikey'] });
      // 后端已把新 Key 写回 .env；主进程会在下一次 401 时自动重新读取。
      qc.invalidateQueries({ queryKey: ['status'] });
    } catch (e) { notify('重新生成密钥失败', 'error', (e as Error).message); }
    finally { setRotating(false); }
  }

  function openLocal(path: string) {
    if (info?.isDemo) { notify('演示模式不会下载扩展文件', 'warning'); return; }
    const url = `${info?.backendBase || 'http://127.0.0.1:18610'}${path}`;
    if (desktop?.openExternal) desktop.openExternal(url); else window.open(url, '_blank');
  }

  return (
    <div data-testid="page-integration">
      <PageHeader eyebrow="OPENAI-COMPATIBLE GATEWAY" title="接入与 API" subtitle="其它客户端、脚本或工作流都可以通过本机标准 REST 接口接入。下面是你当前实例的 Base URL、密钥和调用示例。" />

      <div className="settings-grid">
        <div className="stack">
          <Panel title="接入信息" icon={<Link2 size={16} />} subtitle="仅对本机开放，不经过任何第三方云服务">
            <div className="integration-key-row">
              <Field label="Base URL（OpenAI 兼容）" className="key-field">
                <Input readOnly value={baseV1} className="selectable" data-testid="base-url" />
              </Field>
              <Button appearance="secondary" icon={copied === 'base' ? <Check size={15} /> : <Copy size={15} />} onClick={() => copy(baseV1, 'base', 'Base URL ')}>复制地址</Button>
            </div>
            <div className="integration-key-row" style={{ marginTop: 13 }}>
              <Field label="API Key（点击右侧按钮显示 / 复制）" className="key-field" hint="任何持有此密钥的本机进程都可以调用接口；请不要把它提交到 Git 或发给不可信的第三方。">
                <Input readOnly value={reveal ? apiKey : maskKey(apiKey)} className="selectable mono" data-testid="api-key" contentAfter={<Button appearance="subtle" size="small" icon={reveal ? <EyeOff size={15} /> : <Eye size={15} />} onClick={() => setReveal((v) => !v)} aria-label={reveal ? '隐藏 API Key' : '显示 API Key'} title={reveal ? '隐藏' : '显示'} style={{ minWidth: 28 }} />} />
              </Field>
              <Button appearance="secondary" icon={copied === 'key' ? <Check size={15} /> : <KeyRound size={15} />} onClick={() => copy(apiKey, 'key', 'API Key ')}>复制密钥</Button>
              <Tooltip content="生成新的密钥；旧密钥会立即失效，需要同步更新调用方" relationship="label"><Button appearance="secondary" icon={<RefreshCw size={15} />} onClick={() => setRotateOpen(true)}>轮换</Button></Tooltip>
            </div>
            <div style={{ marginTop: 13, display: 'flex', alignItems: 'center', gap: 7, fontSize: 11.5, color: 'var(--text-tertiary)' }}><ShieldCheck size={14} style={{ color: 'var(--success)' }} /> 密钥由本机 .env 管理，不会显示在日志或上传到更新仓库。</div>
          </Panel>

          <Panel title="快速开始" icon={<Terminal size={16} />} subtitle="把 API Key 放进环境变量 MUSE2API_KEY 后即可运行">
            <TabList className="code-tabs" selectedValue={lang} onTabSelect={(_e, d) => setLang(d.value as any)}>
              <Tab value="curl">cURL</Tab><Tab value="python">Python</Tab><Tab value="node">Node.js</Tab>
            </TabList>
            <div className="code-block">
              <div className="code-block-head"><span>{lang === 'curl' ? 'bash' : lang === 'python' ? 'python' : 'javascript'}</span><Button appearance="subtle" size="small" icon={copied === 'code' ? <Check size={13} /> : <Copy size={13} />} onClick={() => copy(code, 'code', '示例代码')} style={{ color: '#a9b8d8' }}>{copied === 'code' ? '已复制' : '复制代码'}</Button></div>
              <pre>{code}</pre>
            </div>
            <div style={{ marginTop: 11, fontSize: 11.5, color: 'var(--text-tertiary)', lineHeight: 1.65 }}>异步图片与视频接口会立即返回任务 ID；请保存 ID 并轮询，不要在轮询时重复创建任务。</div>
          </Panel>
        </div>

        <div className="stack">
          <Panel title="接口一览" icon={<Terminal size={16} />} subtitle={`${info?.isDemo ? '演示' : '当前'}后端提供的主要端点`}>
            <div className="endpoint-list">
              {ENDPOINTS.map((ep) => (
                <div className="endpoint-row" key={`${ep.method}${ep.path}`}>
                  <span className={`endpoint-method ${ep.method === 'POST' ? 'post' : ''}`}>{ep.method}</span>
                  <span className="endpoint-path" title={ep.path}>{ep.path}</span>
                  <span className="endpoint-desc">{ep.desc}</span>
                </div>
              ))}
            </div>
          </Panel>

          <Panel title="浏览器扩展与导入助手" icon={<Download size={16} />} subtitle="从已登录 muse.ai 的浏览器一键同步 Cookie">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.7 }}>推荐使用本实例的 Chrome / Edge 扩展：在 <span className="mono">chrome://extensions</span> 或 <span className="mono">edge://extensions</span> 开启开发者模式并加载解压后的目录。扩展只会把读取到的 Cookie 提交到你填写的本机服务地址。</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <Button appearance="primary" icon={<Download size={15} />} onClick={() => openLocal('/admin/extension')}>下载扩展 ZIP</Button>
                <Button appearance="secondary" icon={<Download size={15} />} onClick={() => openLocal('/admin/cookie-helper?download=1')}>下载 Python 助手</Button>
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-tertiary)', lineHeight: 1.65 }}>也可以在账号池页面点击「导入账号」，直接粘贴 Cookie 请求头或扩展导出的 JSON。</div>
            </div>
          </Panel>
        </div>
      </div>

      <ConfirmDialog open={rotateOpen} title="轮换 API Key" danger confirmLabel="生成新密钥并失效旧密钥" loading={rotating}
        message={<>确定重新生成 API Key？<b style={{ color: 'var(--text-primary)' }}>旧密钥会立即失效</b>，所有正在使用旧密钥的下游客户端都需要更新为本机的新密钥。</>}
        onCancel={() => setRotateOpen(false)} onConfirm={rotateKey} />
    </div>
  );
}
