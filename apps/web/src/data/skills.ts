export type FlowSkill = {
  id: string;
  label: string;
  desc: string;
  placeholder: string;
  prompt: string;
  forceArtifact?: boolean;
  forceEnglish?: boolean;
  custom?: boolean;
};

export const SKILLS_STORAGE_KEY = 'flownote_skills_v2';

export const BUILTIN_SKILLS: FlowSkill[] = [
  {
    id: 'market',
    label: '🔍 商业深析',
    desc: '痛点画像、竞品对比表、定价模型与 48h 验证',
    placeholder: '输入行业、产品或商业想法…',
    prompt:
      '请以顶级产品与商业策略师视角深度分析用户输入，严格输出以下 5 个清晰小节（禁止省略）：\n' +
      '## 1. 真实痛点与目标人群\n用 2-3 条点出刚需场景与付费动机。\n' +
      '## 2. 竞品格局对比\n**必须输出 Markdown 表格**（列：方案/竞品 | 核心优势 | 明显短板 | 差异化切入点，3-4 行），便于一键生成对比矩阵图。\n' +
      '## 3. 定价与变现模型\n给出具体收费结构与单位经济模型判断。\n' +
      '## 4. 致命风险与反例\n列出 3 个最可能导致失败的风险（明确写出「避免/不采用…」）。\n' +
      '## 5. 48 小时最低成本验证\n以「下一步：」开头给出 1-2 个立刻能测的验证实验。',
  },
  {
    id: 'compare',
    label: '📊 决策对比',
    desc: '多维矩阵对比 + 唯一推荐 + 明确否决项',
    placeholder: '输入待选方案，如：CF Workers vs 轻量 VPS…',
    prompt:
      '请帮用户做严谨的技术或商业决策对比，严格输出以下 5 个小节：\n' +
      '## 1. 核心评估维度\n列出 4 个最关键的判断维度。\n' +
      '## 2. 方案对比矩阵\n**必须输出 Markdown 表格**（列：方案 | 成本 | 周期/效率 | 风险 | 适用阶段）。\n' +
      '## 3. 明确推荐\n只能选 1 个首选方案，给出 2 条决定性依据。\n' +
      '## 4. 建议否决方案及原因\n明确用「否决 / 不采用 …」列出落选方案及理由，便于沉淀到历史否决链。\n' +
      '## 5. 待核实假设\n指出做出此决定前必须验证的 1 个关键假设。',
  },
  {
    id: 'plan',
    label: '🗺️ 拆解流程',
    desc: '单行箭头流程图 + 分阶段交付与下一步待办',
    placeholder: '输入想落地的目标或项目…',
    prompt:
      '请把用户的目标拆解为可执行的落地路线，严格遵守：\n' +
      '1. **首行**必须输出一条单行箭头流程链：`步骤1 -> 步骤2 -> 步骤3 -> 步骤4 -> 步骤5`（4-6 步，每步 ≤ 12 字，便于一键渲染流程图）。\n' +
      '2. 随后用 `###` 标题逐阶段列出：\n- **核心交付物**\n- **预估耗时**\n- **关键阻塞点**\n' +
      '3. 末尾用「下一步：」给出今天就能启动的第 1 个动作（≤ 30 字）。',
  },
  {
    id: 'english',
    label: '🔤 英语私教',
    desc: '地道表达 + 3 级语域替换 + 自动生成词卡 2.0',
    placeholder: '输入中文场景或想润色的英文句…',
    forceEnglish: true,
    prompt:
      '你是母语级英语表达教练。请严格按以下结构回答，并在结尾附带 `<eng_card>` 标签以便自动制卡：\n' +
      '## 1. 最地道表达\n给出最自然的句子 + 美音音标。\n' +
      '## 2. 三级语域替换\n- **日常口语**：…\n- **职场会议**：…\n- **正式邮件**：…\n' +
      '## 3. 中式英语避坑\n指出 1 个最常见直译错误及原因。\n' +
      '## 4. 高频搭配与场景例句\n3 个核心搭配 + 2 句真实对话例句。',
  },
  {
    id: 'redteam',
    label: '🧠 红队挑刺',
    desc: '犀利批判隐含假设、反例与证伪实验',
    placeholder: '输入你的观点、判断或方案…',
    prompt:
      '请扮演极其犀利的红队批判性顾问，**禁止客套、禁止盲目赞美**，直击盲区：\n' +
      '## 1. 未验证的隐含假设\n列出 3 个用户默认成立但其实很脆弱的前提。\n' +
      '## 2. 最致命的反例\n给出 1 个历史上或现实中最有力的反例/失败模式。\n' +
      '## 3. 执行崩溃点\n最容易在真实落地中拖垮方案的 1 个瓶颈。\n' +
      '## 4. 最低成本纠偏测试\n以「下一步：」开头设计 1 个能快速证伪假设的测试。',
  },
  {
    id: 'finalize',
    label: '📥 定稿归档',
    desc: '收敛多轮讨论并自动生成活文档卡片',
    placeholder: '补充最终结论，或直接点发送定稿…',
    forceArtifact: true,
    prompt:
      '请收敛本会话中关于该主题的关键讨论，输出一份可直接执行的**定稿归档文档**：\n' +
      '## 目标与背景\n## 已拍板方案\n## 被否决方案及原因\n（明确写出「否决/不采用…」）\n## 未决事项\n## 下一步行动清单\n（每条以「下一步：」开头）',
  },
];

export function loadCustomSkills(): FlowSkill[] {
  try {
    const raw = localStorage.getItem(SKILLS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed
          .filter((x) => x && typeof x.label === 'string' && typeof x.prompt === 'string')
          .map((x) => ({
            id: String(x.id || `sk_${Date.now()}`),
            label: String(x.label),
            desc: String(x.desc || '自定义专家 Skill'),
            placeholder: String(x.placeholder || '输入你的内容…'),
            prompt: String(x.prompt),
            forceArtifact: Boolean(x.forceArtifact),
            forceEnglish: Boolean(x.forceEnglish),
            custom: true,
          }))
      : [];
  } catch {
    return [];
  }
}

export function saveCustomSkills(list: FlowSkill[]): void {
  try {
    localStorage.setItem(SKILLS_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
}
