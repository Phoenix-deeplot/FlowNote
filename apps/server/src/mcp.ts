// Pure Web-API MCP Streamable HTTP Server (5 Tools incl. capture + Invocation Logging)
import {
  hydrateAsset,
  nowIso,
  recordMcpLog,
  recordSyncEvent,
  searchAssets,
  shortId,
  slugify,
  syncFtsForAsset,
  type AssetRow,
  type SqlDriver,
} from './db.ts';
import { broadcastSse } from './sse.ts';

export type JsonRpcReq = {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
};

const MCP_TOOLS = [
  {
    name: 'memory_search',
    description: '检索流记（FlowNote）中沉淀的高价值 L1/L2 卡片（★重点内容权重×1.6，含被否决方案），优先复用历史认知。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        tiers: { type: 'array', items: { type: 'string', enum: ['L1', 'L2'] } },
        project: { type: 'string' },
        limit: { type: 'number' },
      },
      required: ['query'],
    },
  },
  {
    name: 'asset_get',
    description: '读取指定 ID 的 Living Doc 或卡片完整内容、关联英语卡片及原始对话溯源 seq。',
    inputSchema: {
      type: 'object',
      properties: { asset_id: { type: 'string' } },
      required: ['asset_id'],
    },
  },
  {
    name: 'handoff_get',
    description: '获取某个项目的标准化 Handoff 执行上下文，用于 Codex 零解释续做。',
    inputSchema: {
      type: 'object',
      properties: { project: { type: 'string' } },
      required: ['project'],
    },
  },
  {
    name: 'progress_report',
    description: '电脑端 Codex 回写执行进度，并可将待拍板分歧直接推入手机「记录」流。',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string' },
        summary: { type: 'string' },
        needs_decision: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            options: {
              type: 'array',
              items: {
                type: 'object',
                properties: { key: { type: 'string' }, label: { type: 'string' } },
                required: ['key', 'label'],
              },
            },
          },
          required: ['title', 'options'],
        },
      },
      required: ['project', 'summary'],
    },
  },
  {
    name: 'capture',
    description: '供外部 AI 工具（Codex/Cursor/Claude/ChatGPT）直接向流记写入一张结构化卡片。',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        body_md: { type: 'string' },
        type: { type: 'string', enum: ['living_doc', 'knowledge_card', 'task'] },
        project: { type: 'string' },
        value_tier: { type: 'string', enum: ['L1', 'L2'] },
        rejected_options: { type: 'array', items: { type: 'string' } },
      },
      required: ['title', 'body_md'],
    },
  },
];

function rpcOk(id: string | number | null | undefined, result: unknown) {
  return { jsonrpc: '2.0', id: id ?? null, result };
}

function rpcErr(id: string | number | null | undefined, code: number, message: string) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

function toolResult(payload: unknown) {
  return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] };
}

export async function handleMcpRequest(
  driver: SqlDriver,
  req: JsonRpcReq
): Promise<Record<string, unknown> | null> {
  const { id, method, params } = req;
  if (method === 'notifications/initialized') return null;

  if (method === 'initialize') {
    return rpcOk(id, {
      protocolVersion: '2024-11-05',
      capabilities: { tools: {} },
      serverInfo: { name: 'flownote-mcp', version: '2.0.0' },
    });
  }
  if (method === 'ping') return rpcOk(id, {});
  if (method === 'tools/list') return rpcOk(id, { tools: MCP_TOOLS });

  if (method === 'tools/call') {
    const t0 = Date.now();
    const toolName = String(params?.name || '');
    const args = (params?.arguments && typeof params.arguments === 'object'
      ? params.arguments
      : {}) as Record<string, unknown>;

    try {
      if (toolName === 'memory_search') {
        const query = String(args.query || '');
        const tiers = Array.isArray(args.tiers) ? args.tiers.map(String) : ['L1', 'L2'];
        const project = typeof args.project === 'string' ? args.project : undefined;
        const limit = typeof args.limit === 'number' ? args.limit : 10;
        const hits = (await searchAssets(driver, { query, tiers, project, limit })).map((a) => ({
          asset_id: a.id,
          title: a.title,
          type: a.type,
          value_tier: a.valueTier,
          project: a.project,
          file_path: a.filePath,
          summary: a.summary,
          has_highlight: a.hasHighlight,
          rejected_options: a.rejectedOptions,
          sources: a.sources,
        }));
        await recordMcpLog(driver, {
          toolName,
          status: 'ok',
          summary: `query="${query}" → 命中 ${hits.length} 条`,
          durationMs: Date.now() - t0,
        });
        return rpcOk(id, toolResult({ count: hits.length, hits }));
      }

      if (toolName === 'asset_get') {
        const assetId = String(args.asset_id || '');
        const row = await driver.get<AssetRow>('SELECT * FROM assets WHERE id = ?', [assetId]);
        if (!row) {
          await recordMcpLog(driver, { toolName, status: 'error', summary: `未找到 ${assetId}`, durationMs: Date.now() - t0 });
          return rpcErr(id, -32602, `Asset not found: ${assetId}`);
        }
        await recordMcpLog(driver, { toolName, status: 'ok', summary: `读取 ${row.file_path}`, durationMs: Date.now() - t0 });
        return rpcOk(id, toolResult(await hydrateAsset(driver, row)));
      }

      if (toolName === 'handoff_get') {
        const project = slugify(String(args.project || 'general'), 'general');
        const row = await driver.get<AssetRow>(
          `SELECT * FROM assets WHERE project = ? AND value_tier = 'L2' ORDER BY updated_at DESC LIMIT 1`,
          [project]
        );
        if (!row) {
          const fuzzy = await searchAssets(driver, { query: String(args.project || ''), tiers: ['L2'], limit: 1 });
          if (fuzzy.length === 0) {
            await recordMcpLog(driver, { toolName, status: 'ok', summary: `project=${project} 暂无 Handoff`, durationMs: Date.now() - t0 });
            return rpcOk(id, toolResult({ found: false, project, message: '暂无该项目 Handoff 活文档' }));
          }
          await recordMcpLog(driver, { toolName, status: 'ok', summary: `模糊命中 ${fuzzy[0].filePath}`, durationMs: Date.now() - t0 });
          return rpcOk(id, toolResult({ found: true, asset: fuzzy[0] }));
        }
        await recordMcpLog(driver, { toolName, status: 'ok', summary: `返回 ${row.file_path} v${row.version}`, durationMs: Date.now() - t0 });
        return rpcOk(id, toolResult({ found: true, asset: await hydrateAsset(driver, row) }));
      }

      if (toolName === 'capture') {
        const title = String(args.title || '').trim();
        const bodyMd = String(args.body_md || '').trim();
        if (!title || !bodyMd) return rpcErr(id, -32602, 'title and body_md are required');

        const type =
          args.type === 'living_doc' || args.type === 'knowledge_card' || args.type === 'task'
            ? args.type
            : 'knowledge_card';
        const tier = args.value_tier === 'L1' || args.value_tier === 'L2' ? args.value_tier : type === 'living_doc' ? 'L2' : 'L1';
        const project = slugify(String(args.project || 'general'), 'general');
        const rejected = Array.isArray(args.rejected_options) ? args.rejected_options.map(String) : [];
        const assetId = shortId(type === 'living_doc' ? 'doc' : 'card');
        const filePath = type === 'living_doc' ? `projects/${project}.md` : `cards/knowledge/${slugify(title, assetId.slice(-5))}.md`;
        const summary = bodyMd.replace(/[#*`>\n]+/g, ' ').trim().slice(0, 80);
        const ts = nowIso();

        await driver.run(
          `INSERT INTO assets (id, type, value_tier, project, file_path, title, summary, body_md, data_json, rejected_options, status, version, sync_eligible, attachments, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, 'active', 1, 1, '[]', ?, ?)`,
          [assetId, type, tier, project, filePath, title, summary, bodyMd, JSON.stringify(rejected), ts, ts]
        );
        await syncFtsForAsset(driver, { id: assetId, title, summary, body_md: bodyMd, project });
        const syncSeq = await recordSyncEvent(driver, assetId, 'mcp.captured');
        broadcastSse('asset.updated', { assetId, syncSeq, op: 'mcp.captured' });
        await recordMcpLog(driver, { toolName, status: 'ok', summary: `写入 ${filePath}`, durationMs: Date.now() - t0 });
        return rpcOk(id, toolResult({ ok: true, asset_id: assetId, file_path: filePath, sync_seq: syncSeq }));
      }

      if (toolName === 'progress_report') {
        const project = slugify(String(args.project || 'general'), 'general');
        const summary = String(args.summary || '').trim();
        if (!summary) return rpcErr(id, -32602, 'summary is required');

        const ts = nowIso();
        const row = await driver.get<AssetRow>(
          `SELECT * FROM assets WHERE project = ? AND type = 'living_doc' ORDER BY updated_at DESC LIMIT 1`,
          [project]
        );

        let assetId: string;
        let version = 1;
        if (row) {
          assetId = row.id;
          version = row.version + 1;
          const updatedBody = `${row.body_md.trim()}\n\n### 电脑端进度 (${ts.slice(0, 16)})\n- ${summary}`;
          await driver.run(
            `UPDATE assets SET body_md = ?, version = ?, status = ?, updated_at = ? WHERE id = ?`,
            [updatedBody, version, args.needs_decision ? 'needs_decision' : row.status, ts, assetId]
          );
          await syncFtsForAsset(driver, { id: assetId, title: row.title, summary: row.summary, body_md: updatedBody, project: row.project });
        } else {
          assetId = shortId('doc');
          const filePath = `projects/${project}.md`;
          const title = `${project}（项目活文档）`;
          const bodyMd = `## 电脑端进度\n- ${summary}`;
          await driver.run(
            `INSERT INTO assets (id, type, value_tier, project, file_path, title, summary, body_md, data_json, rejected_options, status, version, sync_eligible, attachments, created_at, updated_at)
             VALUES (?, 'living_doc', 'L2', ?, ?, ?, ?, ?, '{}', '[]', ?, 1, 1, '[]', ?, ?)`,
            [assetId, project, filePath, title, summary.slice(0, 80), bodyMd, args.needs_decision ? 'needs_decision' : 'active', ts, ts]
          );
          await syncFtsForAsset(driver, { id: assetId, title, summary: summary.slice(0, 80), body_md: bodyMd, project });
        }

        let decisionId: string | null = null;
        let injectedMsgSeq: number | null = null;

        if (args.needs_decision && typeof args.needs_decision === 'object') {
          const nd = args.needs_decision as { title?: string; options?: Array<{ key?: string; label?: string }> };
          decisionId = shortId('dec');
          const options = Array.isArray(nd.options)
            ? nd.options
                .filter((o) => o && o.key && o.label)
                .map((o) => ({ key: String(o.key), label: String(o.label) }))
            : [];
          const decTitle = String(nd.title || summary);

          const meta = {
            decisionId,
            assetId,
            project,
            decision: { id: decisionId, title: decTitle, options, chosen: null },
          };
          const msgRes = await driver.run(
            `INSERT INTO raw_messages (role, content, modalities, attachments, client_id, meta_json, created_at)
             VALUES ('pc_agent', ?, '["text"]', '[]', ?, ?, ?)`,
            [summary, `mcp_${decisionId}`, JSON.stringify(meta), ts]
          );
          injectedMsgSeq = msgRes.lastInsertRowid;

          await driver.run(
            `INSERT INTO todos (id, kind, source_kind, title, asset_id, decision_id, done, created_at, updated_at)
             VALUES (?, 'decision', 'pc', ?, ?, ?, 0, ?, ?)`,
            [`td_${decisionId}`, decTitle, assetId, decisionId, ts, ts]
          );

          broadcastSse('decision.pushed', {
            seq: injectedMsgSeq,
            role: 'pc_agent',
            content: summary,
            meta,
            createdAt: ts,
          });
        } else {
          const msgRes = await driver.run(
            `INSERT INTO raw_messages (role, content, modalities, attachments, client_id, meta_json, created_at)
             VALUES ('pc_agent', ?, '["text"]', '[]', NULL, ?, ?)`,
            [summary, JSON.stringify({ assetId, project }), ts]
          );
          injectedMsgSeq = msgRes.lastInsertRowid;
          broadcastSse('message.created', {
            seq: injectedMsgSeq,
            role: 'pc_agent',
            content: summary,
            createdAt: ts,
          });
        }

        const syncSeq = await recordSyncEvent(driver, assetId, 'progress.reported');
        broadcastSse('asset.updated', { assetId, syncSeq, op: 'progress.reported' });
        await recordMcpLog(driver, {
          toolName,
          status: 'ok',
          summary: `${project}: ${decisionId ? '推送待拍板决策' : '更新进度'}`,
          durationMs: Date.now() - t0,
        });

        return rpcOk(
          id,
          toolResult({
            ok: true,
            asset_id: assetId,
            version,
            sync_seq: syncSeq,
            decision_id: decisionId,
            injected_to_stream: true,
            message_seq: injectedMsgSeq,
          })
        );
      }

      return rpcErr(id, -32601, `Unknown tool: ${toolName}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await recordMcpLog(driver, { toolName, status: 'error', summary: msg, durationMs: Date.now() - t0 });
      return rpcErr(id, -32000, msg);
    }
  }

  return rpcErr(id, -32601, `Method not found: ${String(method)}`);
}
