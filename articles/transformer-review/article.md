> 一个 Transformer 层不是一堆算子的堆叠，而是一条可以被展开、分块、量化和映射到硅片上的数据流。

2017 年，Vaswani 等人在 *Attention Is All You Need* 里把序列建模的核心从循环结构换成了矩阵乘法。这个改动表面上只是“换了一个算子”，实际上改变了三件事：训练可以沿序列并行，长程依赖不再需要逐步传递，模型规模可以随着矩阵乘法的吞吐一起增长。今天的大语言模型、视觉骨干、语音识别、蛋白质结构预测，乃至边缘 FPGA 上的推理加速器，几乎都共享同一组基本积木：Q/K/V 投影、缩放点积注意力、前馈网络、残差与归一化。[^1]

这篇综述不打算把 Transformer 讲成“很多层的堆叠”，而是沿着一条更工程化的路线展开：先把数学写清楚，再把同一组公式落到 PyTorch、NumPy、CUDA、C、HLS 与 Verilog 里，最后讨论这些算子在 FPGA 上究竟受什么限制。贯穿全文的问题是同一个：**当计算、存储和带宽不在同一个量级时，我们应该改变算法、改变数据布局，还是改变硬件？**

> [!NOTE] 本文路线
> - **数学层**：缩放点积注意力、多头、位置编码、归一化与训练目标。
> - **实现层**：从 PyTorch 的 `scaled_dot_product_attention` 到 CUDA tiling、INT8 GEMV、HLS GEMM 与 Verilog MAC。
> - **应用层**：语言、视觉、多模态、语音、生物、时序与代码智能中的同一块积木。
> - **硬件层**：roofline、量化、systolic array、KV cache，以及 FTRANS、FlightLLM、FINN、hls4ml 的设计取舍。

---

## 从序列建模到矩阵乘法

在 Transformer 之前，序列模型的主流是 RNN、LSTM 与 CNN。它们的共同点是**时间步之间存在数据依赖**：第 $t$ 步的隐藏状态必须等第 $t-1$ 步算完。这个依赖在训练时可以靠 teacher forcing 部分缓解，但在推理时是硬约束；序列越长，GPU 的并行度越难填满。

Transformer 的处理方式是把“时间”降级为**位置**：所有 token 同时进入网络，彼此之间的关系由注意力矩阵一次算完。代价是注意力对序列长度是二次的；收益是每一层都能写成若干个大的矩阵乘法，而矩阵乘法恰好是 GPU、TPU 和 FPGA 都擅长的形状。

| 结构 | 每层复杂度 | 训练并行度 | 长程依赖 | 主要瓶颈 |
| --- | --- | --- | --- | --- |
| RNN / LSTM | $O(n d^2)$ | 沿时间串行 | 逐步衰减 | 序列依赖、kernel launch |
| CNN（膨胀/因果） | $O(k n d^2)$ | 沿序列并行 | 受感受野限制 | 局部性、显存 |
| Self-Attention | $O(n^2 d)$ | 沿序列并行 | 直接连接 | 注意力矩阵的显存与带宽 |

> [!QUOTE] 原论文
> “The dominant sequence transduction models are based on complex recurrent or convolutional neural networks... We propose a new simple network architecture, the Transformer, based solely on attention mechanisms.”
>
> —— Vaswani et al., 2017

一个标准的 decoder-only Transformer 可以写成下面的数据流：

1. token embedding 与位置信息相加；
2. 重复 $N$ 次：LayerNorm → 多头自注意力 → 残差 → LayerNorm → FFN → 残差；
3. 最后一层归一化，接语言模型头，输出词表 logits。

不同的模型变体主要在三个地方分叉：归一化放在注意力之前还是之后、位置信息以什么方式注入、注意力是 full、causal 还是稀疏。其余部分惊人地一致。理解这条数据流，比记住某个模型的超参数更重要。

---

## 数学基础：缩放点积注意力

### 符号与数据流

给定一个长度为 $n$、维度为 $d$ 的 token 序列 $X\in\mathbb{R}^{n\times d}$，每一层先做三个线性投影：

$$
Q=XW_Q,\qquad K=XW_K,\qquad V=XW_V,
$$

其中 $W_Q,W_K,W_V\in\mathbb{R}^{d\times d_k}$。$Q$ 的每一行是一个 query，$K$ 的每一行是一个 key，$V$ 的每一行是要被加权的 value。注意力做的事情，是让每个 query 在所有 key 上计算相似度，归一化成权重，再对 value 做加权和。

$$
\begin{equation}
\operatorname{Attention}(Q,K,V)
=\operatorname{softmax}\!\left(\frac{QK^{\top}}{\sqrt{d_k}}\right)V
\tag{2.1}
\end{equation}
$$

这里的 softmax 是**按行**做的：第 $i$ 行表示第 $i$ 个 query 对所有 key 的注意力分布，因此每一行的和为 1。矩阵 $QK^{\top}$ 的形状是 $n\times n$；当 $n=8{,}192$ 时，单头、单层的注意力矩阵就有 6,700 万个元素，这正是长上下文的第一道墙。

### 为什么要除以 $\sqrt{d_k}$

假设 $q$ 与 $k$ 的每个分量独立、均值为 0、方差为 1，那么点积

$$
q\cdot k=\sum_{i=1}^{d_k}q_i k_i
$$

的均值为 0，方差为 $d_k$。当 $d_k=64$ 时，logits 的标准差约为 8；当 $d_k=128$ 时约为 11。softmax 对输入的尺度非常敏感：logits 一大，最大项迅速接近 1，其余接近 0，梯度随之消失。除以 $\sqrt{d_k}$ 把方差拉回 1 附近，让注意力在初始化时处于“温和”的区域。

$$
\begin{equation}
\mathbb{E}[q\cdot k]=0,\qquad
\operatorname{Var}(q\cdot k)=d_k
\quad\Longrightarrow\quad
\operatorname{Var}\!\left(\frac{q\cdot k}{\sqrt{d_k}}\right)=1
\tag{2.2}
\end{equation}
$$

> [!IMPORTANT] 缩放因子不是玄学
> 它不是为了让数值“好看”，而是为了让 softmax 的输入方差与层数、维度解耦。换成长上下文模型时，如果改了 $d_k$ 或初始化方案，缩放因子的作用会重新变得重要。

### softmax 的数值稳定性

直接计算 $\exp(z_i)$ 在 $z_i$ 较大时会溢出。标准做法是先减去该行的最大值：

$$
\operatorname{softmax}(z)_i
=\frac{\exp(z_i-\max_j z_j)}
{\sum_j \exp(z_j-\max_j z_j)}.
$$

这个变换不改变结果，因为分子分母同乘了 $e^{-\max_j z_j}$。在 GPU 上，减最大值通常与行归约融合在同一个 kernel 里；在 FPGA 上，它决定了是否需要一块额外的行缓存来保存最大值与指数和。FlashAttention 的 online softmax 把这个过程拆成按 tile 的增量更新，使得注意力不需要在显存里物化完整的 $n\times n$ 矩阵。[^2]

> [!CAUTION] 掩码的位置
> causal mask 必须在 softmax **之前**注入，通常把非法位置置为 $-\infty$。如果在 softmax 之后再把上三角置零，行和就不再为 1，输出会被系统性地放大。

### 因果掩码与复杂度

decoder-only 模型使用下三角掩码：第 $i$ 个 token 只能看到 $j\le i$ 的 token。掩码矩阵 $M\in\{0,-\infty\}^{n\times n}$ 与 logits 相加后再 softmax：

$$
\operatorname{softmax}\!\left(\frac{QK^{\top}}{\sqrt{d_k}}+M\right)V.
$$

| 操作 | 计算量 | 显存/带宽 | 备注 |
| --- | --- | --- | --- |
| Q/K/V 投影 | $3\cdot 2nd^2$ | $O(nd)$ | GEMM，compute-bound |
| $QK^{\top}$ | $2n^2d$ | $O(n^2)$ | 长序列时主导 |
| softmax | $O(n^2)$ | $O(n^2)$ | 行归约，memory-bound |
| $PV$ | $2n^2d$ | $O(n^2)$ | GEMM |
| FFN | $2\cdot 2nd\cdot 4d$ | $O(nd)$ | 通常是最大的一笔 GEMM |

当 $n\ll d$ 时，投影与 FFN 的 GEMM 占主导；当 $n$ 接近或超过 $d$ 时，$n^2d$ 的注意力项开始压过一切。这个分界线是后面讨论 GPU/FPGA 数据布局的起点。

![缩放点积注意力的数据流：X 经线性投影得到 Q/K/V，计算 QKᵀ/√d，掩码与 softmax 后与 V 相乘。](figs/attention.svg "注意力数据流")

***

## 多头、位置与长度外推

### 多头不是简单的并行

单头注意力只能学习一种“相似度”。多头把 $d$ 维空间切成 $h$ 个子空间，每个头独立计算注意力，再拼接起来：

$$
\begin{equation}
\begin{aligned}
\operatorname{head}_i &= \operatorname{Attention}(QW_i^Q,\,KW_i^K,\,VW_i^V),\\
\operatorname{MultiHead}(Q,K,V) &= \operatorname{Concat}(\operatorname{head}_1,\dots,\operatorname{head}_h)\,W^O.
\end{aligned}
\tag{3.1}
\end{equation}
$$

如果 $d_k=d/h$，多头的总计算量与单头几乎相同，但模型可以同时关注不同的关系：有的头偏向局部共现，有的头偏向句法依存，有的头在长距离上传递实体信息。多头也带来一个硬件问题：每个头的 $Q/K/V$ 是独立的小矩阵，FPGA 上如果把头维度和 batch 维度映射到不同的并行维度，片上缓存的布局会直接决定利用率。

> [!TIP] 头数不是越多越好
> 头数增加会降低每个头的维度，注意力的表达更“碎”，但 $QK^{\top}$ 的算术强度不变；在固定算力下，头数更多往往意味着更多的调度与缓存开销。工程上更常见的是固定 $d_k$，让头数随 $d$ 增长。

### 绝对位置编码

最早的 Transformer 使用正弦位置编码，把位置写成不同频率的正弦/余弦：

$$
\begin{equation}
PE_{(pos,2i)}=\sin\!\left(\frac{pos}{10000^{2i/d}}\right),\qquad
PE_{(pos,2i+1)}=\cos\!\left(\frac{pos}{10000^{2i/d}}\right).
\tag{3.2}
\end{equation}
$$

它的好处是不需要学习参数，且 $PE_{pos+k}$ 可以写成 $PE_{pos}$ 的线性变换，理论上允许模型表达相对位移。但在实际的长上下文外推中，正弦编码的表现并不稳定：模型在训练长度之外会遇到没见过的频率组合。

### RoPE：把相对位置写进旋转

RoPE（Rotary Position Embedding）不再把位置向量加到 token 上，而是把 query/key 的每一对维度看作二维平面，按位置旋转一个角度。对第 $i$ 对维度：

$$
R_{\Theta,m}^{(i)}=
\begin{bmatrix}
\cos m\theta_i & -\sin m\theta_i\\
\sin m\theta_i & \cos m\theta_i
\end{bmatrix},
\qquad
\theta_i=10000^{-2i/d}.
$$

把旋转作用到 $q_m$ 与 $k_n$ 上，点积只依赖相对位移 $m-n$：

$$
\begin{equation}
\begin{aligned}
q_m &= R_{\Theta,m}\,W_q x_m,\\
q_m^{\top}k_n &= (W_q x_m)^{\top}R_{\Theta,n-m}(W_k x_n).
\end{aligned}
\tag{3.3}
\end{equation}
$$

这就是 RoPE 的核心：**绝对位置被写进旋转，注意力看到的却是相对位置**。它没有额外参数，数值上也比加法位置编码更适合长序列；代价是旋转会作用到每个头的每一对维度，硬件实现需要额外的旋转因子表或实时三角函数。[^3]

> [!WARNING] RoPE 的 base 与插值
> 把 base 从 10,000 改大，可以拉长低频周期，改善长上下文；但它不是免费的：频率表、数值范围和训练长度都会一起变化。常见的 NTK/YaRN 插值是在“不重新训练”的前提下做频率缩放，必须和评测长度一起验证。

### ALiBi：用线性偏置替代位置嵌入

ALiBi 走另一条路：不加位置向量，也不旋转，而是在注意力 logits 上直接加一个与距离成正比的负偏置：

$$
\begin{equation}
\operatorname{softmax}\!\left(\frac{q_i k_j^{\top}}{\sqrt{d_k}}+m_h\,(j-i)\right),
\qquad j\le i.
\tag{3.4}
\end{equation}
$$

每个头有独立的斜率 $m_h$，距离越远惩罚越大。它没有位置参数，训练长度之外的行为更平滑，因此在长度外推上很有吸引力。[^4]

| 位置方案 | 额外参数 | 相对位置 | 长上下文外推 | 硬件成本 |
| --- | --- | --- | --- | --- |
| 学习式绝对编码 | $n_{\max}\times d$ | 弱 | 差 | 查表 |
| 正弦编码 | 0 | 中 | 中 | 三角函数 |
| RoPE | 0 | 强 | 好（需插值） | 旋转因子 |
| ALiBi | 每头一个斜率 | 强 | 好 | 加法 |

___

## 残差、归一化与训练稳定性

### Post-LN 与 Pre-LN

Transformer 的每个子层都包着残差连接。残差的位置决定了梯度回传的路径：

$$
\begin{equation}
\begin{aligned}
\text{Post-LN: } & y=\operatorname{LN}\!\left(x+\operatorname{Sublayer}(x)\right),\\
\text{Pre-LN: } & y=x+\operatorname{Sublayer}\!\left(\operatorname{LN}(x)\right).
\end{aligned}
\tag{4.1}
\end{equation}
$$

Post-LN 是原论文的写法，表达能力强，但训练初期对 warmup 很敏感：归一化在残差之后，梯度必须穿过 LN 才能回到输入。Pre-LN 把 LN 放在子层之前，残差路径上是一条“干净”的恒等映射，梯度可以更直接地回传。代价是深层的残差流会不断累积，最终需要一次额外的 final LN。[^5]

> [!QUESTION] 为什么 Pre-LN 更稳？
> 因为残差主干上不再有 LN 的雅可比矩阵。Post-LN 的梯度要经过每一层的 LN，层数一多，链式乘积容易变得病态；Pre-LN 把归一化移到旁路，主干近似恒等，优化器可以用更大的学习率。

### LayerNorm 与 RMSNorm

LayerNorm 对每个 token 的 $d$ 个特征做标准化，再学习缩放与偏移：

$$
\begin{equation}
\operatorname{LN}(x)=\gamma\odot
\frac{x-\mu}{\sqrt{\sigma^2+\epsilon}}+\beta,
\qquad
\mu=\frac{1}{d}\sum_i x_i,\quad
\sigma^2=\frac{1}{d}\sum_i (x_i-\mu)^2.
\tag{4.2}
\end{equation}
$$

RMSNorm 去掉了均值中心化，只保留均方根：

$$
\operatorname{RMSNorm}(x)=\gamma\odot
\frac{x}{\sqrt{\frac{1}{d}\sum_i x_i^2+\epsilon}}.
$$

它少了一次均值归约和一次减法，在硬件上更容易做成流式；在很多 LLM 中，精度损失可以忽略。LayerNorm 与 RMSNorm 都是**按 token** 的，和 batch 无关，这使得它们可以在序列维度上完全并行，但在 FPGA 上需要一块行缓存来保存当前 token 的所有特征。

| 方案 | 归约 | 参数 | 数值稳定性 | 硬件友好度 |
| --- | --- | --- | --- | --- |
| LayerNorm | 均值 + 方差 | $\gamma,\beta$ | 好 | 中 |
| RMSNorm | 均方根 | $\gamma$ | 好（无均值） | 高 |
| BatchNorm | 跨 batch | $\gamma,\beta$ | 依赖 batch | 不适用于变长序列 |

### 初始化、warmup 与混合精度

Transformer 的训练稳定性由一组“看起来无关”的细节共同决定：初始化尺度、学习率 warmup、梯度裁剪、残差缩放、混合精度的 loss scaling。Pre-LN 让深层网络更容易训练，但并没有消除 warmup 的必要性；在 FP16/BF16 下，softmax 与 LayerNorm 的归约仍然建议用 FP32 累加，否则长序列上的误差会累积。

> [!TIP] 一个实用的默认组合
> Pre-LN + RMSNorm + AdamW + 线性 warmup + 梯度裁剪 1.0，通常是训练 LLM 的稳妥起点；如果显存允许，注意力与 FFN 用 BF16，softmax/LN 的归约用 FP32。

---

## 训练目标、缩放律与推理缓存

### 自回归目标

decoder-only 语言模型把序列的联合概率分解为条件概率的乘积：

$$
p_\theta(x_{1:n})=\prod_{t=1}^{n}p_\theta(x_t\mid x_{<t}).
$$

训练时使用 teacher forcing，把真实的前缀喂给模型，并在每个位置计算交叉熵：

$$
\begin{equation}
\mathcal{L}(\theta)=-\frac{1}{n}\sum_{t=1}^{n}
\log p_\theta(x_t\mid x_{<t}).
\tag{5.1}
\end{equation}
$$

注意输入与标签错开一位：输入是 $x_{1:n-1}$，标签是 $x_{2:n}$。这个 shift 看起来是细节，但在实现里决定了 causal mask 的形状、position id 的对齐方式，以及 KV cache 的第一步从哪里开始。

### 缩放律

Kaplan 等人的工作表明，模型损失随参数量、数据量和计算量呈幂律下降；Chinchilla 进一步指出，在固定计算预算下，模型参数与训练 token 数应当大致同比例增长，约 **20 个 token / 参数** 是一个计算最优的起点。[^6]

$$
\begin{equation}
L(N,D)\approx L_\infty + aN^{-\alpha}+bD^{-\beta},
\tag{5.2}
\end{equation}
$$

其中 $N$ 是参数量，$D$ 是训练 token 数。这个公式不是“定律”，而是对实验区间的拟合；它最大的价值是提醒我们：**只放大模型、不放大数据，是在浪费算力**。对硬件设计者来说，它还有一个隐含含义：训练和推理的瓶颈不同，不能拿训练吞吐去推断推理延迟。

| 阶段 | 主要操作 | 算术强度 | 典型瓶颈 |
| --- | --- | --- | --- |
| Prefill | 全序列 GEMM + 注意力 | 高 | 算力、显存带宽 |
| Decode（单 token） | GEMV + KV 读取 | 低 | HBM 带宽、KV cache |
| 长上下文 Prefill | 注意力 $n^2d$ | 中 | 注意力显存、softmax |
| 长上下文 Decode | KV 读取 + 小 GEMV | 极低 | 带宽、片上缓存 |

### KV cache

自回归推理时，每生成一个 token，都要把新的 key/value 追加到缓存，避免重复计算历史。每层、每个 token 的 KV cache 大小是：

$$
\begin{equation}
M_{\text{kv}}
=2\cdot L\cdot n\cdot d\cdot b,
\tag{5.3}
\end{equation}
$$

其中 $L$ 是层数，$n$ 是上下文长度，$d$ 是隐藏维度，$b$ 是每个元素的字节数。对一个 32 层、$d=4096$、$n=8192$、FP16 的模型，单条序列的 KV cache 约为 $2\times32\times8192\times4096\times2\approx 34$ GB。这个数字解释了为什么长上下文推理的第一问题是显存，而不是算力。

> [!CAUTION] KV cache 的真实成本
> KV cache 不是一个“可选的优化”，而是长上下文推理的硬成本。MQA 让所有头共享一组 K/V，GQA 让若干 query 头共享一组 K/V，本质上都是在用“表达能力”换“带宽与容量”。[^7]

多查询注意力（MQA）把 K/V 头数降为 1，分组查询注意力（GQA）把 query 头分成若干组，每组共享一组 K/V。它们把 KV cache 缩小 $h/h_{kv}$ 倍，同时保持大部分质量；在 decode 阶段，这个比例几乎直接转化为吞吐提升。

---

## 高效注意力：从稀疏到状态空间

标准的 full attention 对序列长度是二次的。长上下文、长文档、长视频把这个问题从“理论复杂度”变成了“显存与延迟的硬约束”。过去几年出现了四条主要路线：**稀疏化、低秩/线性化、核方法、以及用状态空间模型替代注意力**。它们的共同目标是把 $O(n^2)$ 的注意力矩阵变成 $O(n)$ 或 $O(n\log n)$ 的访问模式，代价通常是表达能力或实现复杂度。

| 路线 | 代表 | 复杂度 | 显存 | 硬件友好度 | 主要代价 |
| --- | --- | --- | --- | --- | --- |
| 滑动窗口/稀疏 | Longformer、BigBird | $O(nw)$ | $O(nw)$ | 高（规则块稀疏） | 全局信息需额外 token |
| 低秩 | Linformer | $O(nk)$ | $O(nk)$ | 高 | 低秩假设强 |
| 核/线性 | Performer、Linear Transformer | $O(nd^2)$ | $O(nd)$ | 中（前缀和） | 近似误差、遗忘 |
| 状态空间 | Mamba、S4 | $O(n)$ | $O(d^2)$ | 高（流式） | 选择性/长程记忆 |
| 精确 IO 感知 | FlashAttention | $O(n^2)$ 计算 | $O(n)$ 显存 | 高（tiling） | 仍是二次计算 |

### 稀疏注意力：把矩阵切成块

Longformer 把注意力限制在滑动窗口内，再插入少量全局 token；BigBird 组合了窗口、全局与随机连接，并给出近似理论保证。[^17] 从硬件角度看，**规则块稀疏**比任意稀疏更友好：块大小为 64/128 时，$QK^{\top}$ 可以按块跳过，片上缓存与 DMA 的粒度也更容易对齐。真正难的是“全局 token”的广播与不同头之间的稀疏模式不一致，这会让编译器难以做静态调度。

$$
\begin{equation}
\operatorname{Attn}_{\text{local}}(Q,K,V)_i
=\operatorname{softmax}\!\left(\frac{q_i K_{[i-w,i+w]}^{\top}}{\sqrt{d_k}}\right)V_{[i-w,i+w]}.
\tag{6.1}
\end{equation}
$$

### 线性注意力：用结合律换掉二次矩阵

标准注意力先算 $QK^{\top}$，再乘 $V$。如果用一个特征映射 $\phi(\cdot)$ 近似 softmax 核，就可以先用结合律把 $K^{\top}V$ 聚合起来：

$$
\begin{equation}
\operatorname{LinearAttn}(Q,K,V)_i
=\frac{\phi(q_i)^{\top}\sum_{j=1}^{n}\phi(k_j)v_j^{\top}}
{\phi(q_i)^{\top}\sum_{j=1}^{n}\phi(k_j)}.
\tag{6.2}
\end{equation}
$$

这样每个位置只需要与一个 $d\times d$ 的“全局状态”交互，复杂度从 $O(n^2d)$ 降到 $O(nd^2)$；在自回归场景里，这个状态可以用前缀和增量维护。[^18] 代价是：$\phi$ 的近似会损失 softmax 的尖锐性，长序列上的“遗忘”也更明显。硬件上它很迷人——没有 $n\times n$ 矩阵，只有一次 $d\times d$ 的状态更新；但如果精度不够，长程检索会先坏掉。

> [!WARNING] 线性注意力不是免费午餐
> 它把“每个 query 看所有 key”换成了“所有 key 压进一个状态”。状态容量有限，训练分布之外的长度上，检索类任务往往先出现退化。选它之前，先明确任务是“聚合”还是“精确检索”。

### 状态空间与混合架构

Mamba 用选择性状态空间模型替代注意力：隐状态按时间步递推，参数随输入动态选择，训练时可以并行扫描，推理时是常数级状态。[^19]

$$
\begin{equation}
h_t=\bar{A}h_{t-1}+\bar{B}x_t,\qquad
y_t=Ch_t+Dx_t.
\tag{6.3}
\end{equation}
$$

它的复杂度对序列长度是线性的，推理时不需要 KV cache，天然适合流式与超长序列；代价是“精确回看某个位置”的能力弱于 full attention。因此近年的工程实践更倾向于**混合架构**：大部分层用线性/SSM，少量层保留 full attention，用注意力做精确检索，用状态空间做长程聚合。

| 任务 | 更适合 | 原因 |
| --- | --- | --- |
| 长文档摘要 | 稀疏/线性/SSM | 主要需求是聚合，长度大 |
| 代码补全 | full/滑窗 | 需要精确回看定义与调用 |
| 长视频 | 稀疏/SSM | 帧数巨大，局部性强 |
| 检索增强 | full/混合 | 需要精确匹配与引用 |
| 流式语音 | SSM/线性 | 常数状态、低延迟 |

> [!TIP] 先问“是否需要精确回看”
> 如果任务的答案是“从长历史里精确取出某一句”，full attention 仍然是最稳的；如果答案是“把长历史压缩成一个可用的摘要”，线性/SSM 才值得付出近似误差。

---

## 训练系统：并行、显存与吞吐

把模型写出来只是第一步。真正决定能否训练的，是显存账本与通信拓扑。一个参数量为 $P$ 的模型，在混合精度 + Adam 下，仅参数、梯度与优化器状态就占：

$$
\begin{equation}
M_{\text{state}}
\approx \underbrace{2P}_{\text{bf16 权重}}
+\underbrace{2P}_{\text{bf16 梯度}}
+\underbrace{12P}_{\text{fp32 master + Adam }m,v}
=16P\ \text{bytes}.
\tag{7.1}
\end{equation}
$$

再加上激活值 $M_{\text{act}}$，7B 模型的状态就接近 112 GB；如果不做并行或重算，单卡很难放下。训练系统的核心，就是把 $M_{\text{state}}$ 与 $M_{\text{act}}$ 切到多张卡上，同时让通信不要成为新的瓶颈。

### 显存账本

| 组成 | 典型字节数 | 是否随 batch/seq 增长 | 优化手段 |
| --- | --- | --- | --- |
| 权重（bf16） | $2P$ | 否 | ZeRO-3 / TP |
| 梯度（bf16） | $2P$ | 否 | ZeRO-2/3 |
| 优化器状态（fp32） | $12P$ | 否 | ZeRO-1/2/3、8-bit Adam |
| 激活值 | 与层数、batch、seq 成正比 | 是 | checkpointing、SP、融合 |
| 临时 workspace | 与 kernel 有关 | 是 | 融合、tiling、减少中间张量 |

### 四种并行

- **数据并行（DP）**：每张卡有完整模型，切 batch；梯度 all-reduce。实现简单，但显存不省。
- **张量并行（TP）**：把单层的矩阵乘按列/行切到多卡；每层都要 all-reduce，通信频繁，适合高带宽互连。
- **流水线并行（PP）**：按层切分，micro-batch 流水；需要处理气泡与激活显存。
- **序列并行（SP）**：把序列维度切开，配合 attention/MLP 的通信；长序列训练常用。

ZeRO 把优化器状态、梯度、参数分阶段切分，本质上是“用通信换显存”。3D 并行（DP × TP × PP）是训练大模型最常见的组合；选择哪一种，取决于模型大小、集群拓扑与序列长度，而不是某一种“最优”。

> [!EXAMPLE] 一个 7B 模型的粗账
> 16P ≈ 112 GB 状态，加上激活与 workspace，单卡 80 GB 放不下；用 8 卡 ZeRO-3 或 TP=8 可以放下，但通信量会显著上升。若序列很长，激活值可能超过状态本身，checkpointing 与 SP 的优先级会高于继续切参数。

### 重算、精度与 MFU

激活重算（activation checkpointing）在前向时只保存少数层的激活，反向时重算中间结果；它用额外算力换显存，通常能换来更大的 batch 或更长的序列。混合精度则把大部分 GEMM 放到 BF16/FP16，把 softmax、LayerNorm 与 loss 的归约留在 FP32。

MFU（Model FLOPs Utilization）是训练吞吐的常用指标：实际达到的模型 FLOPs 除以硬件峰值。它受限于矩阵形状、通信、重算与 kernel 效率；一个“峰值很高”的芯片，如果在小 batch/短序列上跑不出大的 GEMM，MFU 仍然会很低。对硬件设计者来说，这意味着：**训练性能不是单个 MAC 的峰值，而是整个数据流与通信拓扑的函数。**

> [!INFO] 训练与推理的硬件指标不同
> 训练看 MFU、互连带宽、显存容量与稳定性；推理看单 token 延迟、吞吐、KV cache 带宽与能效。用训练卡的峰值去推断推理卡的表现，往往会高估。

---

## 代码实现：从 PyTorch 到 RTL

同一个注意力公式，在不同层次的代码里有不同的“形状”。下面的实现不是完整工程，而是**同一数学对象在不同抽象层的投影**：Python 关注可读性与自动微分，MATLAB/NumPy 关注矩阵方向与向量化，CUDA 关注 tiling 与 shared memory，C/HLS 关注定点与流水线，Verilog 关注时钟与乘法器。

| 实现层 | 关注点 | 典型工具 | 本文代码 |
| --- | --- | --- | --- |
| 框架 | 自动微分、融合 kernel | PyTorch | `SelfAttention` |
| 数值原型 | 形状、稳定性 | NumPy | `stable_attention` |
| 数值脚本 | 矩阵方向、向量化 | MATLAB | `attention.m` |
| GPU | tiling、online softmax | CUDA | `attn_fwd` 伪 kernel |
| CPU/DSP | 定点、SIMD | C | `gemv_i8` |
| FPGA HLS | pragma、流水线、数组划分 | Vitis HLS | `gemm_i8` |
| RTL | 时序、并行度、位宽 | Verilog | `mac` |
| 部署 | 量化、编译、调度 | Vitis AI | YAML + Bash |

### PyTorch：最小可读实现

```python
import torch
import torch.nn as nn
import torch.nn.functional as F


class SelfAttention(nn.Module):
    def __init__(
        self,
        d_model: int,
        n_heads: int,
        dropout: float = 0.0,
    ):
        super().__init__()
        assert d_model % n_heads == 0
        self.d_head = d_model // n_heads
        self.n_heads = n_heads
        self.qkv = nn.Linear(d_model, 3 * d_model, bias=False)
        self.out = nn.Linear(d_model, d_model, bias=False)
        self.drop = nn.Dropout(dropout)

    def forward(
        self,
        x: torch.Tensor,
        causal: bool = True,
    ) -> torch.Tensor:
        b, n, d = x.shape
        q, k, v = self.qkv(x).chunk(3, dim=-1)
        q = q.view(b, n, self.n_heads, self.d_head).transpose(1, 2)
        k = k.view(b, n, self.n_heads, self.d_head).transpose(1, 2)
        v = v.view(b, n, self.n_heads, self.d_head).transpose(1, 2)
        y = F.scaled_dot_product_attention(
            q, k, v,
            is_causal=causal,
            dropout_p=self.drop.p if self.training else 0.0,
        )
        y = y.transpose(1, 2).contiguous().view(b, n, d)
        return self.out(y)
```

`scaled_dot_product_attention` 把缩放、mask、softmax 和加权和融合在一个 kernel 里，并根据硬件选择 FlashAttention、memory-efficient 或数学等价的后端。它的输入形状是 `(batch, heads, seq, head_dim)`；如果 shape 写错，报错往往发生在很深的 kernel 里，而不是这一行。**先把 shape 写成注释，再写代码**，是比调试更快的方法。

### NumPy：把数学摊开

```python
import numpy as np


def stable_softmax(x: np.ndarray, axis: int = -1) -> np.ndarray:
    x = x - x.max(axis=axis, keepdims=True)
    e = np.exp(x)
    return e / e.sum(axis=axis, keepdims=True)


def stable_attention(q, k, v, mask=None):
    # q: (..., n, d_k), k/v: (..., n, d_k)
    scale = 1.0 / np.sqrt(q.shape[-1])
    scores = q @ k.swapaxes(-1, -2) * scale
    if mask is not None:
        scores = np.where(mask, scores, -np.inf)
    return stable_softmax(scores, axis=-1) @ v
```

这段代码故意保留了 `max`、`exp`、`sum`、`@` 四个步骤，因为它们在硬件上对应四种不同的资源：行归约、LUT/指数、累加器、矩阵乘。把 NumPy 版本当作黄金参考，再用它去对拍 CUDA/HLS 的输出，是硬件验证最省时间的路径。

### MATLAB：把同一公式写成矩阵脚本

MATLAB 在物理、信号处理与教学里仍然很常见；它的列主序、`'` 转置和向量化写法，会把注意力的行/列方向直接暴露出来。下面的函数与 NumPy 版本一一对应，只是 `S` 的每一列对应一个 query：

```matlab
function Y = attention(Q, K, V, mask)
% Scaled dot-product attention, column-major convention.
    d = size(Q, 1);
    S = (Q' * K) / sqrt(d);
    if nargin > 3 && ~isempty(mask)
        S(~mask) = -Inf;
    end
    S = S - max(S, [], 2);           % row-wise max for stability
    P = exp(S) ./ sum(exp(S), 2);
    Y = P * V';
end
```

这段代码的重点不是“MATLAB 能不能跑”，而是它把矩阵方向写在了语法里：`Q'` 是转置，`max(S, [], 2)` 是行归约，`./` 与 `*` 区分逐元素和矩阵乘。把它与 NumPy 版本对拍，可以快速检查转置、广播和归一化方向是否写反。

### CUDA：tiling 与 online softmax

```cuda
// 简化示意：每个 CTA 处理一个 head 的一个 query tile。
// 真正的 FlashAttention 还会做 K/V 的循环分块、warp 级归约和异步拷贝。
__global__ void attn_fwd(const float* Q, const float* K, const float* V,
                         float* O, int n, int d, float scale) {
    extern __shared__ float smem[];      // K/V tile + softmax 暂存
    float m = -INFINITY;                 // 行最大值
    float l = 0.0f;                      // 行指数和
    float acc = 0.0f;                    // 输出累加
    for (int tile = 0; tile < n; tile += TILE) {
        // 1) 载入 K/V tile 到 smem
        // 2) 计算 S = Q_tile * K_tile^T * scale
        // 3) 用新的 tile 最大值更新 m，重标定 acc 与 l
        // 4) acc += exp(S - m) * V_tile
    }
    // O = acc / l
}
```

这段伪 kernel 的核心不是语法，而是 **online softmax**：不保存完整的 $n\times n$ 矩阵，而是随着 K/V tile 的推进，增量维护最大值 $m$、指数和 $l$ 与输出累加器。它把注意力的显存从 $O(n^2)$ 降到 $O(n)$，代价是更多的重标定与片上同步。[^8]

### C：INT8 量化的 GEMV

```c
#include <stdint.h>
#include <math.h>

static inline int32_t dot_i8(const int8_t *w, const int8_t *x, int n) {
    int32_t acc = 0;
    for (int i = 0; i < n; ++i) acc += (int32_t)w[i] * (int32_t)x[i];
    return acc;
}

void gemv_i8(const int8_t *w, const int8_t *x, float *y,
             const float *scale_w, float scale_x,
             int rows, int cols) {
    for (int r = 0; r < rows; ++r) {
        int32_t acc = dot_i8(w + (size_t)r * cols, x, cols);
        // 一个常见的错误：在 int32 域里直接乘两个 scale，
        // 先转 float，再乘，避免定点溢出与精度损失。
        y[r] = (float)acc * scale_w[r] * scale_x;
    }
}
```

INT8 GEMV 是 decode 阶段最常见的算子：权重是静态的，激活是动态的，每个输出元素都要读取一整行权重。它的算术强度接近 1 FLOP/Byte，因此几乎完全受内存带宽限制；FPGA 上的优化重点不是乘法器数量，而是权重分块、burst 长度和片上复用。

### HLS：把循环映射成流水线

```cpp
#include "ap_int.h"

#define M 64
#define N 64
#define K 64

void gemm_i8(const ap_int<8> A[M][K],
             const ap_int<8> B[K][N],
             ap_int<32> C[M][N]) {
#pragma HLS ARRAY_PARTITION variable=A cyclic factor=8 dim=2
#pragma HLS ARRAY_PARTITION variable=B cyclic factor=8 dim=1
#pragma HLS ARRAY_PARTITION variable=C cyclic factor=8 dim=2

    for (int i = 0; i < M; ++i) {
        for (int j = 0; j < N; ++j) {
#pragma HLS PIPELINE II=1
            ap_int<32> acc = 0;
            for (int k = 0; k < K; ++k) {
                acc += A[i][k] * B[k][j];
            }
            C[i][j] = acc;
        }
    }
}
```

三个 pragma 分别解决三个问题：`ARRAY_PARTITION` 把二维数组切成多个 bank，避免同一个周期内的端口冲突；`PIPELINE II=1` 要求每周期接受一个新迭代；`ap_int<8>` 让综合器知道位宽，而不是用 32 位整数做 8 位乘法。实际工程里还要加 `DATAFLOW`、双缓冲与 AXI 接口，但上面的骨架已经能说明 HLS 的思考方式：**用循环结构描述并行度，用 pragma 约束资源**。

### Verilog：一个 MAC 的时序

```verilog
module mac #(parameter W = 8) (
    input  wire                 clk,
    input  wire                 rst_n,
    input  wire signed [W-1:0]  a,
    input  wire signed [W-1:0]  b,
    input  wire                 valid_in,
    output reg  signed [2*W:0]  acc,
    output reg                  valid_out
);
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            acc <= 0;
            valid_out <= 0;
        end else if (valid_in) begin
            acc <= acc + a * b;
            valid_out <= 1;
        end else begin
            valid_out <= 0;
        end
    end
endmodule
```

一个 MAC 看起来简单，但 systolic array 的关键在于**数据流动的节拍**：权重从左侧进入、激活从上方进入、部分和向下传递；每个 PE 在每个周期完成一次乘加，结果在二维阵列里“波前”式推进。把上面的 MAC 复制成 $8\times8$ 的阵列，再配上行/列缓存，就是最朴素的权重固定（weight-stationary）GEMM。

### Vitis AI：量化与编译

```yaml
# 最小化的量化/编译配置（示意，具体字段随工具版本变化）
model: transformer.onnx
input_shape: [1, 128]
precision: int8
calibration:
  method: percentile
  percentile: 99.9
  samples: 512
compile:
  target: versal
  optimize: latency
  batch: 1
```

```bash
#!/usr/bin/env bash
set -euo pipefail

vai_q_onnx quantize \
  --input_model transformer.onnx \
  --calibration_data calib/ \
  --output_dir build/int8 \
  --config quant_config.json

vai_c_xir --xmodel build/int8/transformer.xmodel \
  --arch arch.json \
  --output_dir build/overlay
```

工具链把“模型 → 量化 → 编译 → 部署”串成一条流水线，但它不会替你做数据布局决策。量化配置里的 percentile、per-channel/per-tensor、以及是否保留某些层为 FP16，都会改变精度与吞吐；编译器的 schedule 也会受 batch、序列长度和片上缓存约束。**先确定推理形态（prefill/decode、batch、上下文长度），再调量化参数**，顺序反过来通常会在最后发现瓶颈不在精度。

> [!BUG] 三个最常见的实现错误
> 1. mask 的 dtype 与 logits 不一致，导致 `-inf` 在混合精度下变成 `NaN`；
> 2. 把 `scale` 放在 softmax 之后，或者对已经归一化的权重再乘一次；
> 3. KV cache 的 `position_id` 与 RoPE 的偏移不一致，短序列正常、长序列漂移。

> [!DEBUG] 对拍顺序
> 先对拍 NumPy 与 PyTorch 的 `max|diff|`，再对拍 PyTorch 与 CUDA；硬件侧先跑全零/全一/随机三种输入，最后才跑真实权重。每一步都保存输入、输出和中间张量的 checksum，否则你会在“结果不对”里浪费一周。

---

## 应用原理：同一块积木的七种形态

Transformer 的“通用性”不是因为注意力本身神奇，而是因为它提供了一个**可微的、内容寻址的聚合算子**：每个位置根据内容决定从哪些位置取信息。不同领域改变的是 tokenization、注意力模式与训练目标，而不是基本积木。

### 语言：下一 token 预测

decoder-only LLM 把文本切成 subword token，使用 causal attention，训练目标是下一 token 的交叉熵。它的规模由缩放律驱动，推理由 KV cache 驱动；预训练、指令微调、偏好对齐是三个不同的数据/目标阶段，但底层仍是同一套层。

### 视觉：把图像切成 patch

ViT 把图像切成 $16\times16$ 的 patch，线性投影成 token，加上位置编码，直接送进 Transformer encoder。它没有卷积的局部性先验，因而需要更多数据或更强的增强；但在大规模预训练下，ViT 的扩展性非常好。[^9] Swin 等变体把注意力限制在窗口内，换取高分辨率下的效率。

### 多模态：对比学习对齐两个编码器

CLIP 用一个图像编码器和一个文本编码器，把匹配的图文对在嵌入空间拉近、不匹配的推远。它的损失是对称的 InfoNCE：

$$
\begin{equation}
\mathcal{L}=-\frac{1}{B}\sum_{i=1}^{B}
\log\frac{\exp(\langle u_i,v_i\rangle/\tau)}
{\sum_{j=1}^{B}\exp(\langle u_i,v_j\rangle/\tau)},
\tag{7.1}
\end{equation}
$$

其中 $u_i$ 是图像嵌入，$v_i$ 是文本嵌入，$\tau$ 是温度。注意力的角色从“序列内聚合”变成了“跨模态匹配”，但 Q/K/V 的投影与相似度计算没有变。[^10]

### 语音：encoder-decoder 与 cross-attention

Whisper 把 log-Mel 频谱切成帧，送进 encoder；decoder 用 cross-attention 从 encoder 的输出里取声学信息，同时用 causal self-attention 生成文本。多任务 token（语言、时间戳、翻译）被放进 decoder 的输入，同一个模型可以完成转写、翻译与语言识别。[^11]

### 生物：残基 token 与结构约束

AlphaFold 2 的 Evoformer 把氨基酸序列当作 token，把残基对的关系当作 pair representation；注意力在序列维度与 pair 维度之间交替，几何约束通过三角更新注入。这里的“位置编码”不再是简单的 1D 位置，而是进化信息与空间距离。[^12]

### 时序与代码

时间序列把窗口切成 patch token，使用通道混合或通道独立策略；代码模型把源码/AST 切成 token，依赖长上下文与工具调用。它们的共同点是：token 的语义密度高、序列长、对位置与局部结构敏感，因此 RoPE/ALiBi、滑动窗口与稀疏注意力经常一起出现。

| 领域 | token | 注意力模式 | 训练目标 | 主要瓶颈 |
| --- | --- | --- | --- | --- |
| 语言 | subword | causal | 下一 token | KV cache、带宽 |
| 视觉 | patch | full / window | 分类/对比/生成 | 高分辨率下的 $n^2$ |
| 多模态 | patch + text | 双向/因果 | 对比/生成 | 双塔带宽 |
| 语音 | Mel 帧 | encoder-decoder | 转写/翻译 | 长音频 |
| 生物 | 残基 | pair-biased | 结构/掩码 | 显存、几何约束 |
| 时序 | patch | causal/window | 预测 | 长上下文 |
| 代码 | token/AST | causal | 下一 token | 长上下文、工具调用 |

还有一个常被忽略的变量是 tokenization：同样的模型，换一种分词粒度，序列长度、词表大小、长程依赖的形态都会改变。视觉的 patch 大小、语音的帧移、代码的 AST 粒度，本质上都是在决定“注意力的基本单位”。在硬件上，tokenization 还会影响输入缓冲、embedding 查表与 KV cache 的对齐；它不是预处理阶段的小事，而是整个数据流的第一道分块决策。

> [!ABSTRACT] 选择注意力的四个问题
> 1. 序列有多长？$n^2$ 是否已经是主要成本？
> 2. 是否存在因果顺序？训练时能否看到未来？
> 3. 局部性有多强？窗口/卷积混合是否足够？
> 4. 推理是 prefill 还是 decode？前者看算力，后者看带宽。

+++

## FPGA 部署：从算子到数据流

到这里，讨论的对象要从“模型”切换到“芯片”。在 GPU 上，我们习惯把注意力写成一个 kernel，把 GEMM 交给 cuBLAS；在 FPGA 上，没有固定的指令集，也没有大容量的末级缓存，只有可编程的逻辑、片上 SRAM、DSP 与有限的 HBM 带宽。**同一组数学公式，在 FPGA 上首先是一张数据流图，其次才是一段代码。**

### 为什么是 FPGA

| 维度 | GPU | FPGA | ASIC |
| --- | --- | --- | --- |
| 峰值算力 | 高 | 中 | 高 |
| 能效 | 中 | 高 | 最高 |
| 延迟确定性 | 中 | 高 | 高 |
| 数据布局 | 受限于 kernel/缓存 | 可定制 | 可定制 |
| 迭代成本 | 低 | 中 | 极高 |
| 适合的场景 | 训练、通用推理 | 边缘、低延迟、专用推理 | 大规模量产 |

FPGA 的优势不是“比 GPU 快”，而是**可以把数据流做成最适合当前模型的样子**：权重可以常驻片上，KV cache 可以放在 URAM，softmax 可以与 GEMM 融合，I/O 可以直接接网络或传感器。代价是峰值算力较低、编译周期长、动态 shape 支持差。对 Transformer 推理来说，最值得用 FPGA 的场景通常是：固定 shape、低延迟、批量小、对能效敏感，或者需要把推理放进数据通路（SmartNIC、传感器前端）。

### Roofline：先看数据，再看算力

roofline 模型把性能写成算力与带宽的较小值：

$$
\begin{equation}
P=\min\left(P_{\text{peak}},\; I\cdot B\right),
\qquad
I=\frac{\text{FLOPs}}{\text{Bytes}},
\tag{8.1}
\end{equation}
$$

其中 $I$ 是算术强度，$B$ 是可用带宽。一个算子的工作点落在斜线（带宽受限）还是平台（算力受限），决定了优化方向：带宽受限时，减少数据搬运比增加乘法器更有效；算力受限时，才值得堆 MAC。

| 工作负载 | 算术强度 | 工作点 | 优化重点 |
| --- | --- | --- | --- |
| Prefill GEMM（大 batch） | 高 | 算力 | 提高 DSP 利用率、减少气泡 |
| Decode GEMV（单 batch） | 低 | 带宽 | 权重压缩、片上复用、KV cache |
| 长上下文注意力 | 中 | 先算力后带宽 | tiling、online softmax、SRAM |
| Softmax / LayerNorm | 极低 | 带宽 | 融合、向量化、减少回写 |

> [!IMPORTANT] 先确定推理形态
> prefill 与 decode 是两种不同的硬件问题。prefill 可以吃满 systolic array，decode 往往被 HBM 带宽和 KV cache 卡住。用 prefill 的吞吐去代表 decode 的延迟，是评测里最常见的错误。

![FPGA 上的 Transformer 推理数据流：HBM、tile buffer、systolic array、softmax/RMSNorm 与写回；插图为 roofline 工作点。](figs/fpga.svg "FPGA 数据流与 roofline")

### 量化：把浮点变成整数，但不要丢掉异常值

对称线性量化的基本形式是：

$$
\begin{equation}
x_q=\operatorname{clamp}\!\left(\operatorname{round}\!\left(\frac{x}{s}\right)+z,\;q_{\min},q_{\max}\right),
\qquad
\hat{x}=s\,(x_q-z),
\tag{8.2}
\end{equation}
$$

其中 $s$ 是 scale，$z$ 是 zero-point；对称量化通常取 $z=0$。权重可以 per-channel 量化，激活通常 per-tensor 或 per-token；softmax 的输出在 $[0,1]$，可以用无符号定点，但要注意行和归一化后的精度。

LLM 量化的难点不是“平均值”，而是**异常值**：少数通道的激活比其他通道大一个数量级，直接 INT8 会把它们截断。SmoothQuant 把激活的尺度迁移到权重上：

$$
\begin{equation}
Y=(X\operatorname{diag}(s)^{-1})(\operatorname{diag}(s)W),
\tag{8.3}
\end{equation}
$$

GPTQ 用二阶信息做逐层后训练量化，AWQ 则保护对激活最敏感的权重通道。[^13] 在 FPGA 上，量化还多了一层约束：DSP 的位宽、乘法器的打包方式、以及累加器的溢出。INT8 的乘加可以映射到 DSP48/DSP58 的乘法器，但 per-channel scale 的除法往往要转成移位或查表；INT4 可以进一步压缩权重，但解包与非对称 zero-point 会带来额外的逻辑。

> [!DANGER] 定点溢出
> 在 FPGA 上，`int32` 累加器不是无限的。一个 $K=4096$ 的 INT8 点积，最坏情况需要 22 位左右；如果再把 bias、残差和 LayerNorm 的中间值塞进同一个累加器，溢出会以“偶尔错一个 token”的形式出现，非常难查。位宽分析要在综合之前做，而不是在板上看到 NaN 之后。

### 数据流：weight-stationary 还是 output-stationary

systolic array 的核心是“让数据在阵列里流动，而不是在内存里来回搬”。两种常见策略：

- **weight-stationary**：权重预加载到 PE，激活从左侧流入，部分和向下传递。适合 decode 这种权重复用高、激活少的场景。
- **output-stationary**：每个 PE 固定负责一个输出 tile，A/B 从两侧流入。适合大 batch 的 prefill GEMM。

| 策略 | 权重复用 | 激活复用 | 适合 | 片上缓存 |
| --- | --- | --- | --- | --- |
| Weight-stationary | 高 | 低 | decode、批量小 | 权重 tile |
| Output-stationary | 低 | 高 | prefill、批量大 | 输出 tile |
| Row-stationary | 中 | 中 | 通用 GEMM | A/B/输出 |

在 HLS 里，数据流通过 `DATAFLOW`、`PIPELINE` 与 `ARRAY_PARTITION` 表达；在 RTL 里，它变成 valid/ready 握手、双缓冲与 bank 划分。无论哪种语言，目标都一样：**让每个周期都有用，让每次 HBM 读取都被复用**。

### 注意力、softmax 与归一化的硬件化

注意力的硬件实现通常分成三段：$QK^{\top}$ 的 GEMM、softmax、$PV$ 的 GEMM。难点在中间那段：softmax 需要行最大值、指数、求和、倒数，每一步都依赖整行数据。online softmax 把这三步拆成按 tile 的增量更新：

$$
\begin{equation}
\begin{aligned}
m^{(t)} &= \max\left(m^{(t-1)},\ \max_j s_j^{(t)}\right),\\
\ell^{(t)} &= e^{m^{(t-1)}-m^{(t)}}\ell^{(t-1)}
 + \sum_j e^{s_j^{(t)}-m^{(t)}},\\
o^{(t)} &= e^{m^{(t-1)}-m^{(t)}}o^{(t-1)}
 + \sum_j e^{s_j^{(t)}-m^{(t)}}v_j.
\end{aligned}
\tag{8.4}
\end{equation}
$$

这样就不需要把完整的 $n\times n$ 矩阵写回 HBM；代价是每个 tile 都要做一次重标定。FPGA 上通常用查找表近似 $e^x$，用 reciprocal 近似 $1/\ell$，并把 $m$、$\ell$、$o$ 放在寄存器/BRAM 中。精度评估不能只看单步误差，要看**整行归一化后的相对误差**，因为 softmax 的误差会沿着 $PV$ 传播。

LayerNorm/RMSNorm 的硬件化相对直接：读入一行、求均值/方差、归一化、乘 $\gamma$、写回。它是 memory-bound 的，融合进前后算子（比如残差与 GEMM 的 epilogue）比单独做一个 kernel 更划算。RMSNorm 少一次均值归约，在流式实现里更受欢迎。

> [!SUCCESS] FPGA 擅长的部分
> 固定 shape 的大 GEMM、权重常驻的 decode、可融合的 epilogue、低延迟的流式归一化、以及需要确定性延迟的在线推理。

> [!FAILURE] FPGA 不擅长的部分
> 频繁变化的 shape、动态稀疏、超大 batch 的训练、需要频繁 host-device 同步的控制流，以及“先跑起来再优化”的迭代方式。

### KV cache 与 HBM

decode 阶段每生成一个 token，都要读取历史 K/V。KV cache 的容量公式在 5.3 已经给出；在 FPGA 上，它通常放在 HBM，热点 tile 放在 URAM/BRAM。优化手段包括：

1. **GQA/MQA**：减少 K/V 头数，直接降低带宽；
2. **paged KV**：按页管理，避免为最大长度预留连续显存；
3. **KV 量化**：INT8/FP8，注意 key 的量化对注意力分布更敏感；
4. **tile 复用**：把当前 query 需要的 K/V tile 预取到片上，减少重复读取。

> [!INFO] 工具链的选择
> - **FINN**：面向量化神经网络的数据流编译，适合把固定网络映射成流式 FPGA 架构；
> - **hls4ml**：从 Keras/PyTorch 生成 HLS，迭代快，适合低延迟中小模型；
> - **Vitis AI / Ryzen AI**：AMD 的量化、编译与运行时，已支持 Transformer 的 BF16/INT8 管线；
> - **Brevitas**：量化感知训练，常与 FINN/hls4ml 搭配。[^14]

### 代表工作：FTRANS 与 FlightLLM

FTRANS 是较早把 Transformer 推理映射到 FPGA 的工作之一。它用 block-circulant 矩阵压缩权重，把注意力与 FFN 的矩阵乘法转成更适合硬件的循环结构，并在 FPGA 上实现了端到端的 Transformer 加速。[^15] 它的价值不在于某个绝对数字，而在于展示了“算法压缩 + 数据流”可以在资源受限的 FPGA 上跑通 Transformer。

FlightLLM 则把问题推进到 LLM：它提出了一套完整的 FPGA 映射流程，覆盖 prefill/decode、KV cache 管理与量化，并针对长序列与动态 batch 做了工程化处理。[^16] 这类工作说明，FPGA 的竞争力不只在峰值算力，而在**把整条推理链路放进一张可定制的数据流图**。

| 工作 | 重点 | 精度/结构 | 启示 |
| --- | --- | --- | --- |
| FTRANS | block-circulant 权重压缩 | 定点/压缩 | 算法与硬件协同设计 |
| FlightLLM | LLM 全流程映射 | 量化 + KV cache | 系统级数据流比单算子更重要 |
| FINN | 量化网络数据流 | 低位宽 | 流式架构与层融合 |
| hls4ml | HLS 生成 | 可变精度 | 快速迭代与低延迟 |

### 设计空间

把上面的因素放在一起，FPGA Transformer 的设计空间可以写成五个维度：**序列长度、batch、精度、稀疏性、存储层次**。每一个维度都会改变 roofline 的工作点，也会改变“该优化哪一段”的答案。

| 维度 | 小 | 大 | 影响 |
| --- | --- | --- | --- |
| 序列长度 | 短上下文 | 长上下文 | 注意力 $n^2$、KV cache |
| Batch | 1（decode） | 大（prefill） | 算力/带宽工作点 |
| 精度 | INT4/INT8 | BF16/FP16 | DSP 利用率、精度 |
| 稀疏性 | 稠密 | 结构化稀疏 | 复用与调度 |
| 存储 | 片上 SRAM | HBM | 带宽、容量、延迟 |

### 从仿真到板级

HLS 的 C 仿真、综合报告与板级实测之间通常隔着三件事。第一是**接口**：综合报告里的 II=1 只说明循环可以每周期启动，不代表 AXI burst 能持续供给数据；HBM 的随机访问、跨 clock domain 的 FIFO、以及 host 侧的对齐，都会把纸面带宽打成折扣。第二是**时序**：高频率下布线延迟会让关键路径退化，综合器为了收敛可能插入额外的 pipeline，改变你原本假设的节拍。第三是**功耗与散热**：峰值算力只在短时窗口成立，持续负载下的降频会让“理论 TOPS”失去意义。

因此，板级验证至少要报告：实际时钟、DSP/BRAM/URAM 利用率、HBM 读写带宽、端到端延迟、功耗与温度，以及在这些条件下跑出的精度。只报“资源占用 + 峰值算力”的工作，很难复现。

#### 复现清单

板级结果至少应留下以下记录，否则无法复现：

- 模型版本、精度、输入 shape 与 batch；
- 时钟频率、综合参数、资源利用率；
- HBM/AXI 带宽、校准集与随机种子；
- 延迟、吞吐、功耗与温度。

---

## 工程权衡与验证清单

### 评测指标

| 指标 | 定义 | 常见陷阱 |
| --- | --- | --- |
| 延迟 | 端到端或单 token | 只测 kernel，不测数据传输 |
| 吞吐 | tokens/s 或 samples/s | 用 prefill 代表 decode |
| 能效 | tokens/J | 不含板卡与冷却 |
| 精度 | 任务指标 / 困惑度 | 只测 perplexity，不测下游 |
| 利用率 | DSP/BRAM/HBM 占比 | 只看峰值，不看实际 stall |
| 成本 | 单卡/单板/云实例 | 忽略编译与维护成本 |

> [!EXAMPLE] 一个容易犯的对比错误
> 用 batch=64、seq=512 的 prefill 吞吐去对比 batch=1、seq=4096 的 decode 延迟，得到的“加速比”没有意义。比较之前先固定：模型、精度、batch、输入/输出长度、是否含 tokenization、是否含数据传输。

### 一个粗算案例

假设一个 7B 参数的 decoder-only 模型：32 层、$d=4096$、4k 上下文、INT8 权重。权重约 7 GB；每个 token 的 KV cache 约

$$
2\times32\times4096\times1\ \text{byte}=256\ \text{KB},
$$

4k 上下文约 1 GB。Prefill 的模型 FLOPs 约 $2Pn=2\times7\times10^9\times4096\approx5.7\times10^{13}$，即约 57 TFLOP；decode 每 token 约 $2P=14$ GFLOP。

| 阶段 | 计算量 | 关键数据 | 粗算 | 受限 |
| --- | --- | --- | --- | --- |
| Prefill（4k） | ~57 TFLOP | 7 GB 权重 + 1 GB KV | 0.7–3 s | 算力 |
| Decode（每 token） | ~14 GFLOP | ~8 GB 权重 + KV 读取 | 20–40 ms | HBM 带宽 |
| 4k 生成（100 token） | ~1.4 TFLOP | KV 持续增长 | 2–4 s | 带宽 + 调度 |

这些数字不是 benchmark，而是用来判断工作点：prefill 的算术强度高，优化乘法器与数据复用；decode 的算术强度接近 1 FLOP/Byte，优化权重压缩、KV cache 与 HBM 访问。一个在 prefill 上很漂亮的加速器，未必能在 decode 上赢；反过来，一个 decode 优化得很好的设计，也可能在长上下文 prefill 上被 $n^2$ 拖垮。

### 验证清单

- [x] 数学：注意力、softmax、LayerNorm/RMSNorm 的公式与维度检查；
- [x] 框架：PyTorch 与 NumPy 的数值对拍（max abs diff）；
- [x] GPU：CUDA kernel 的 tiling 与 online softmax；
- [x] 硬件：HLS/Verilog 的位宽、流水线与资源估算；
- [ ] 板级：真实权重、真实输入、端到端延迟与能效；
- [ ] 精度：INT8/INT4 在长上下文与稀有 token 上的退化；
- [ ] 可复现：校准集、编译参数、随机种子与版本锁定。

> [!TODO] 下一轮要补的实验
> 1. 在同一块 FPGA 上对比 weight-stationary 与 output-stationary 的 decode 延迟；
> 2. 用 GQA 把 KV cache 压缩 4 倍，测长上下文吞吐；
> 3. 对 softmax 的 LUT 精度做 sweep，画出“精度—资源”曲线；
> 4. 把 FTRANS/FlightLLM 的公开数据与自己的基线放在同一张 roofline 图上。

### 给 FPGA Transformer 论文的十个问题

1. 推理形态是 prefill、decode 还是混合？batch 与序列长度是多少？
2. 峰值算力是 INT8 还是 BF16？DSP 利用率是多少？
3. 权重与 KV cache 分别放在哪一层存储？带宽是多少？
4. 注意力是否物化了 $n\times n$ 矩阵？softmax 是否 online？
5. 量化是 PTQ 还是 QAT？per-channel 还是 per-tensor？
6. 是否报告了端到端延迟，而不是单算子延迟？
7. 是否包含 host-device 传输与 tokenization？
8. 在不同序列长度上，性能曲线是否仍然成立？
9. 精度是在什么任务、什么数据上测的？
10. 与 GPU 的对比是否固定了 batch、精度与上下文长度？

---

## 结论

Transformer 的成功，表面上是“注意力击败了循环”，本质上是**把序列建模变成了可并行、可扩展、可映射的矩阵运算**。数学上，它是一个内容寻址的加权平均；工程上，它是一组 GEMM、softmax、归一化与数据搬运；硬件上，它是一条受 roofline 约束的数据流。

三个结论值得带走：

1. **数学决定上限，数据布局决定下限。** 注意力的 $O(n^2)$ 是算法问题，但真正让推理慢下来的，往往是 KV cache 的带宽与 softmax 的归约。
2. **训练与推理是两种硬件问题。** 训练看算力与显存，decode 看带宽与容量；不要用同一个 roofline 工作点去解释两者。
3. **FPGA 的机会在“整条链路”。** 单看 GEMM，FPGA 很难赢 GPU；但把量化、KV cache、softmax 与 I/O 融进一张数据流图，FPGA 可以在低延迟、低批量、高能效的场景里建立优势。

> 把算子放回数据流里，很多“架构问题”会变成“搬运问题”。

### 三个仍未解决的问题

1. **长上下文与精确检索的张力**。线性注意力与 SSM 把成本降到线性，但在“从十万 token 里精确取出某个定义”这类任务上，full attention 仍然更可靠。混合架构如何在层数、头数与状态容量之间分配，还没有通用答案。
2. **软硬件协同的评测标准**。同一模型在不同精度、batch、上下文长度下的最优数据流可能完全不同；论文之间缺少统一的 roofline 报告格式，导致“加速比”经常不可比。
3. **能效与可复现性**。峰值能效容易测，持续负载下的能效与热行为难测；量化、稀疏与编译器的版本差异，也会让复现变得困难。对 FPGA 来说，这恰恰是工程价值所在：确定性的延迟与可定制的数据流，只有配上可复现的测量，才是真正的优势。

---

## 作者与贡献

| 作者 | xid | uid | 负责 |
| --- | --- | --- | --- |
| 林澈 | lin-che-01 | 1027 | 数学、注意力与位置编码 |
| 周予安 | zhou-yuan-02 | 2048 | 训练目标、缩放律与评测 |
| 陈墨 | chen-mo-07 | 4096 | PyTorch/NumPy/CUDA 代码 |
| 许知远 | xu-zhiyuan-11 | 8192 | FPGA、量化与 RTL |

> [!NOTE] 作者说明
> uid 直接以整数显示，不做账号解析；xid 为作者标识。本文为 HNPT 专栏样张，用于验证长文、公式、代码、图表与多作者元数据的渲染。

---

## 参考与延伸阅读

1. Vaswani et al. *Attention Is All You Need*. NeurIPS 2017. [arXiv:1706.03762](https://arxiv.org/abs/1706.03762)
2. Harvard NLP. *The Annotated Transformer*. [nlp.seas.harvard.edu](https://nlp.seas.harvard.edu/annotated-transformer/)
3. Ba, Kiros, Hinton. *Layer Normalization*. [arXiv:1607.06450](https://arxiv.org/abs/1607.06450)
4. Xiong et al. *On Layer Normalization in the Transformer Architecture*. [arXiv:2002.04745](https://arxiv.org/abs/2002.04745)
5. Zhang, Sennrich. *Root Mean Square Layer Normalization*. [arXiv:1910.07467](https://arxiv.org/abs/1910.07467)
6. Su et al. *RoFormer: Enhanced Transformer with Rotary Position Embedding*. [arXiv:2104.09864](https://arxiv.org/abs/2104.09864)
7. Press, Smith, Lewis. *Train Short, Test Long: ALiBi*. [arXiv:2108.12409](https://arxiv.org/abs/2108.12409)
8. Dao et al. *FlashAttention*. [arXiv:2205.14135](https://arxiv.org/abs/2205.14135)
9. Dao. *FlashAttention-2*. [arXiv:2307.08691](https://arxiv.org/abs/2307.08691)
10. Dosovitskiy et al. *An Image is Worth 16x16 Words*. [arXiv:2010.11929](https://arxiv.org/abs/2010.11929)
11. Radford et al. *CLIP*. [arXiv:2103.00020](https://arxiv.org/abs/2103.00020)
12. Radford et al. *Whisper*. [arXiv:2212.04356](https://arxiv.org/abs/2212.04356)
13. Jumper et al. *Highly accurate protein structure prediction with AlphaFold*. [Nature](https://doi.org/10.1038/s41586-021-03819-2)
14. Hoffmann et al. *Training Compute-Optimal Large Language Models*. [arXiv:2203.15556](https://arxiv.org/abs/2203.15556)
15. Shazeer. *Fast Transformer Decoding: One Write-Head is All You Need*. [arXiv:1911.02150](https://arxiv.org/abs/1911.02150)
16. Ainslie et al. *GQA: Training Generalized Multi-Query Transformer Models*. [arXiv:2305.13245](https://arxiv.org/abs/2305.13245)
17. Xiao et al. *SmoothQuant*. [arXiv:2211.10438](https://arxiv.org/abs/2211.10438)
18. Frantar et al. *GPTQ*. [arXiv:2210.17323](https://arxiv.org/abs/2210.17323)
19. Lin et al. *AWQ*. [arXiv:2306.00978](https://arxiv.org/abs/2306.00978)
20. Umuroglu et al. *FINN*. [arXiv:1612.07119](https://arxiv.org/abs/1612.07119)
21. Duarte et al. *Fast inference of deep neural networks in FPGAs for particle physics* (hls4ml). [arXiv:1804.06913](https://arxiv.org/abs/1804.06913)
22. Li et al. *FTRANS: Energy-Efficient Acceleration of Transformers using FPGA*. ISLPED 2020. [ORNL](https://impact.ornl.gov/en/publications/ftrans-energy-efficient-acceleration-of-transformers-using-fpga/)
23. Liu et al. *FlightLLM: Efficient Large Language Model Inference with a Complete Mapping Flow on FPGAs*. [arXiv:2401.03868](https://arxiv.org/abs/2401.03868)
24. Williams, Waterman, Patterson. *Roofline: An Insightful Visual Performance Model*. CACM 2009. [DOI](https://doi.org/10.1145/1498765.1498785)
25. AMD. *Vitis AI*. [amd.com](https://www.amd.com/en/developer/resources/vitis-ai.html)
26. PyTorch. *scaled_dot_product_attention*. [pytorch.org](https://pytorch.org/docs/stable/generated/torch.nn.functional.scaled_dot_product_attention.html)
27. Beltagy et al. *Longformer: The Long-Document Transformer*. [arXiv:2004.05150](https://arxiv.org/abs/2004.05150)
28. Zaheer et al. *Big Bird: Transformers for Longer Sequences*. [arXiv:2007.14062](https://arxiv.org/abs/2007.14062)
29. Katharopoulos et al. *Transformers are RNNs*. [arXiv:2006.16236](https://arxiv.org/abs/2006.16236); Choromanski et al. *Performer*. [arXiv:2009.14794](https://arxiv.org/abs/2009.14794)
30. Gu, Dao. *Mamba: Linear-Time Sequence Modeling with Selective State Spaces*. [arXiv:2312.00752](https://arxiv.org/abs/2312.00752)

[^1]: Vaswani et al., *Attention Is All You Need*, NeurIPS 2017. [arXiv:1706.03762](https://arxiv.org/abs/1706.03762)
[^2]: Dao et al., *FlashAttention*, 2022. [arXiv:2205.14135](https://arxiv.org/abs/2205.14135)
[^3]: Su et al., *RoFormer*, 2021. [arXiv:2104.09864](https://arxiv.org/abs/2104.09864)
[^4]: Press et al., *ALiBi*, 2022. [arXiv:2108.12409](https://arxiv.org/abs/2108.12409)
[^5]: Xiong et al., *On Layer Normalization in the Transformer Architecture*, 2020. [arXiv:2002.04745](https://arxiv.org/abs/2002.04745)
[^6]: Hoffmann et al., *Chinchilla*, 2022. [arXiv:2203.15556](https://arxiv.org/abs/2203.15556)
[^7]: Shazeer, *Fast Transformer Decoding*, 2019; Ainslie et al., *GQA*, 2023. [arXiv:1911.02150](https://arxiv.org/abs/1911.02150) / [arXiv:2305.13245](https://arxiv.org/abs/2305.13245)
[^8]: Dao et al., *FlashAttention*, 2022. [arXiv:2205.14135](https://arxiv.org/abs/2205.14135)
[^9]: Dosovitskiy et al., *ViT*, 2021. [arXiv:2010.11929](https://arxiv.org/abs/2010.11929)
[^10]: Radford et al., *CLIP*, 2021. [arXiv:2103.00020](https://arxiv.org/abs/2103.00020)
[^11]: Radford et al., *Whisper*, 2022. [arXiv:2212.04356](https://arxiv.org/abs/2212.04356)
[^12]: Jumper et al., *AlphaFold*, Nature 2021. [DOI](https://doi.org/10.1038/s41586-021-03819-2)
[^13]: Xiao et al., *SmoothQuant*, 2023; Frantar et al., *GPTQ*, 2023; Lin et al., *AWQ*, 2023. [arXiv:2211.10438](https://arxiv.org/abs/2211.10438)
[^14]: Umuroglu et al., *FINN*, 2017; Duarte et al., *hls4ml*, 2018. [arXiv:1612.07119](https://arxiv.org/abs/1612.07119) / [arXiv:1804.06913](https://arxiv.org/abs/1804.06913)
[^15]: Li et al., *FTRANS*, ISLPED 2020. [ORNL](https://impact.ornl.gov/en/publications/ftrans-energy-efficient-acceleration-of-transformers-using-fpga/)
[^16]: Liu et al., *FlightLLM*, 2024. [arXiv:2401.03868](https://arxiv.org/abs/2401.03868)
[^17]: Beltagy et al., *Longformer*, 2020. [arXiv:2004.05150](https://arxiv.org/abs/2004.05150); Zaheer et al., *BigBird*, 2020. [arXiv:2007.14062](https://arxiv.org/abs/2007.14062)
[^18]: Katharopoulos et al., *Transformers are RNNs*, 2020. [arXiv:2006.16236](https://arxiv.org/abs/2006.16236); Choromanski et al., *Performer*, 2021. [arXiv:2009.14794](https://arxiv.org/abs/2009.14794)
[^19]: Gu, Dao, *Mamba*, 2023. [arXiv:2312.00752](https://arxiv.org/abs/2312.00752)
