/* ============================================================
   HNPT 专栏 · 占位数据
   ------------------------------------------------------------
   视觉样张阶段，本文件即「未来的接口契约」：
   - 实验室：后续由主站文章索引生成（Markdown 元数据可直接映射）。
   - 族谱：   /api/hnpt/lineup?year=YYYY
              成员 uid 与主站账号打通后，替换 name / uid 两个字段。
   - 成果：   /api/hnpt/results?season=YYYY
   所有内容均为示意，接入真实数据时只改这里，不动渲染逻辑。
   ============================================================ */

export const labNotes = [
    {
        no: '01',
        title: '拆解一道 CUPT 题目：从现象到可检验的问题',
        en: 'From Phenomenon to a Testable Question',
        abstract:
            '以校赛题目为例，把一段现象描述拆成可测量、可反驳的物理问题，并给出一份可以直接照做的拆题清单。',
        tags: ['方法论', '校赛'],
        read: '6 MIN',
        slug: 'hnpt-lab-01',
        outline: ['现象与边界', '控制参量', '可检验模型', '误差与复现'],
        featured: true,
    },
    {
        no: '02',
        title: '量纲分析与标度律：在实验之前先猜一个答案',
        en: 'Dimensional Analysis & Scaling',
        abstract:
            '不急着搭装置：先用量纲找出控制参数，用标度律估计数量级，再决定实验往哪里做、做到什么精度。',
        tags: ['建模', '理论'],
        read: '9 MIN',
    },
    {
        no: '03',
        title: '实验记录的最小规范：让三个月后的你仍能复现',
        en: 'A Minimal Lab Notebook Standard',
        abstract:
            '记录什么、怎么记、照片与原始数据如何归档——一份可以直接照做的记录规范。',
        tags: ['实验', '规范'],
        read: '7 MIN',
    },
    {
        no: '04',
        title: '文献、引用与致谢：给本科生的检索清单',
        en: 'Reading, Citing, Acknowledging',
        abstract:
            '从关键词到数据库，从引用格式到致谢边界，建立一条可复用的文献工作流。',
        tags: ['写作', '文献'],
        read: '10 MIN',
    },
];

export const cohorts = [
    {
        year: '2026',
        ord: '第三届',
        status: '现役',
        note: '以校赛题为起点，把每个人的方法写进队内共享的册子。',
        members: [
            { glyph: 'α', name: '队员 α', role: '队长 · 理论', uid: 'UID · 预留' },
            { glyph: 'β', name: '队员 β', role: '实验 · 光学', uid: 'UID · 预留' },
            { glyph: 'γ', name: '队员 γ', role: '理论 · 统计', uid: 'UID · 预留' },
            { glyph: 'δ', name: '队员 δ', role: '学术 · 写作', uid: 'UID · 预留' },
        ],
    },
    {
        year: '2025',
        ord: '第二届',
        status: '已毕业',
        note: '第一次完整走完校赛、省赛与国赛的流程，留下可复用的赛程记录。',
        members: [
            { glyph: 'ε', name: '队员 ε', role: '队长 · 实验', uid: 'UID · 预留' },
            { glyph: 'ζ', name: '队员 ζ', role: '理论 · 建模', uid: 'UID · 预留' },
            { glyph: 'η', name: '队员 η', role: '实验 · 数据', uid: 'UID · 预留' },
            { glyph: 'θ', name: '队员 θ', role: '学术 · 答辩', uid: 'UID · 预留' },
        ],
    },
    {
        year: '2024',
        ord: '首届',
        status: '已毕业',
        note: '创队之年。把零散的讨论，整理成一套可以传下去的做法。',
        members: [
            { glyph: 'ι', name: '队员 ι', role: '队长 · 理论', uid: 'UID · 预留' },
            { glyph: 'κ', name: '队员 κ', role: '实验 · 热学', uid: 'UID · 预留' },
            { glyph: 'λ', name: '队员 λ', role: '理论 · 计算', uid: 'UID · 预留' },
            { glyph: 'μ', name: '队员 μ', role: '学术 · 写作', uid: 'UID · 预留' },
        ],
    },
];

export const archiveStats = [
    { n: '03', label: '届队员' },
    { n: '12', label: '名成员' },
    { n: '04', label: '项记录' },
];

export const results = [
    {
        year: '2025',
        event: '中国大学生物理学术竞赛 · 中南赛区',
        note: '团队赛 · 以「瑞利–贝纳德对流」为题',
        award: '团队二等奖',
        team: 'HNPT 2025',
    },
    {
        year: '2025',
        event: '湖南省大学生物理竞赛',
        note: '个人赛 · 2 人参赛',
        award: '一等奖 ×2',
        team: 'HNPT 2025',
    },
    {
        year: '2024',
        event: '湖南师范大学 CUPT 表演赛',
        note: '校内表演赛 · 完整赛制',
        award: '最佳风采奖',
        team: 'HNPT 2024',
    },
    {
        year: '2024',
        event: '湖南省大学生物理竞赛',
        note: '个人赛 · 3 人参赛',
        award: '二等奖 ×2',
        team: 'HNPT 2024',
    },
];
