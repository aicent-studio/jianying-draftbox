/**
 * 纯矢量图文教程组件（零外部图片依赖，任意分辨率高清无损）：
 * - 步骤 1：左右两张 1:1 复刻真实剪映 v6.0.1 界面的等长宽（460 × 440）矢量卡片，上下完全齐平
 * - 步骤 2 / 3：与当前本软件真实界面吻合的暗黑矢量流程图
 * - 全部使用纯色填充，彻底避免跨隐藏容器复用的 SVG 渐变丢失问题
 */

export const STEP1_REAL_HTML = `
<div class="real-guide-grid">
  <!-- 图 1：剪映「草稿参数」界面（460 × 440 等比例） -->
  <figure class="real-shot-card">
    <figcaption class="real-shot-cap">
      <span class="shot-badge">图 1</span>
      <span>打开草稿（不选中任何素材）→ 右侧「草稿参数」点右下角 <strong>修改</strong></span>
    </figcaption>
    <div class="real-shot-stage">
      <svg viewBox="0 0 460 440" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="图1：剪映草稿参数界面，点击右下角修改">
        <!-- 剪映面板外框 -->
        <rect x="8" y="8" width="444" height="424" rx="10" fill="#16171B" stroke="rgba(255,255,255,0.09)" stroke-width="1"/>
        <!-- 顶栏：草稿参数 -->
        <path d="M18 8 H442 Q452 8 452 18 V44 H8 V18 Q8 8 18 8 Z" fill="#212228"/>
        <text x="24" y="31" fill="#D4D7E0" font-size="13.5" font-weight="600" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">草稿参数</text>
        <line x1="8" y1="44" x2="452" y2="44" stroke="rgba(255,255,255,0.06)"/>

        <!-- 参数列表（1:1 还原真实剪映顺序与配色） -->
        <g font-family="Segoe UI, Microsoft YaHei UI, sans-serif" font-size="12.5">
          <text x="24" y="74" fill="#7D8291">草稿名称：</text>
          <text x="116" y="74" fill="#E6E8F0">11月29日</text>

          <text x="24" y="102" fill="#7D8291">保存位置：</text>
          <text x="116" y="102" fill="#A6ACBA" font-size="11.5">C:/Users/.../com.lveditor.draft/11月29日</text>

          <text x="24" y="130" fill="#7D8291">比例：</text>
          <text x="116" y="130" fill="#D8DCE6">适应</text>

          <text x="24" y="158" fill="#7D8291">分辨率：</text>
          <text x="116" y="158" fill="#D8DCE6">适应</text>

          <text x="24" y="186" fill="#7D8291">色彩空间：</text>
          <text x="116" y="186" fill="#D8DCE6">Rec.709 SDR</text>

          <text x="24" y="214" fill="#7D8291">草稿帧率：</text>
          <text x="116" y="214" fill="#D8DCE6">60.00帧/秒</text>

          <text x="24" y="242" fill="#7D8291">导入方式：</text>
          <text x="116" y="242" fill="#FCD34D" font-weight="600">保留在原有位置</text>
        </g>

        <!-- 中部分割线 -->
        <line x1="24" y1="262" x2="436" y2="262" stroke="rgba(255,255,255,0.08)"/>

        <!-- 代理模式 & 自由层级 -->
        <g font-family="Segoe UI, Microsoft YaHei UI, sans-serif" font-size="12.5">
          <text x="24" y="288" fill="#7D8291">代理模式</text>
          <text x="116" y="288" fill="#D8DCE6">未开启</text>
          <circle cx="430" cy="283" r="6.5" fill="none" stroke="#5A5F6E" stroke-width="1.2"/>
          <text x="430" y="287" text-anchor="middle" fill="#6F7485" font-size="9.5">?</text>

          <text x="24" y="316" fill="#7D8291">自由层级：</text>
          <text x="116" y="316" fill="#D8DCE6">已开启</text>
          <circle cx="430" cy="311" r="6.5" fill="none" stroke="#5A5F6E" stroke-width="1.2"/>
          <text x="430" y="315" text-anchor="middle" fill="#6F7485" font-size="9.5">?</text>
        </g>

        <!-- 底部栏真实「修改」按钮位置 -->
        <line x1="8" y1="378" x2="452" y2="378" stroke="rgba(255,255,255,0.05)"/>

        <!-- 真实「修改」按钮 + 高亮框 -->
        <rect x="360" y="388" width="78" height="30" rx="6" fill="#464852"/>
        <rect x="356" y="384" width="86" height="38" rx="9" fill="rgba(82,125,246,0.14)" stroke="#5B86F8" stroke-width="2.2"/>
        <text x="399" y="408" text-anchor="middle" fill="#FFFFFF" font-size="13" font-weight="600" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">修改</text>

        <!-- 指向箭头 -->
        <line x1="316" y1="403" x2="348" y2="403" stroke="#5B86F8" stroke-width="2.2" stroke-linecap="round"/>
        <polyline points="341,397 349,403 341,409" fill="none" stroke="#5B86F8" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>

        <!-- 标注胶囊 ① -->
        <rect x="148" y="387" width="160" height="32" rx="16" fill="#18223D" stroke="#5B86F8" stroke-width="1.8"/>
        <circle cx="165" cy="403" r="10.5" fill="#5B86F8"/>
        <text x="165" y="407" text-anchor="middle" fill="#FFFFFF" font-size="12" font-weight="700" font-family="Segoe UI, sans-serif">1</text>
        <text x="184" y="408" fill="#FFFFFF" font-size="12.5" font-weight="600" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">点右下角「修改」</text>
      </svg>
    </div>
  </figure>

  <!-- 图 2：剪映「草稿设置」弹窗（完全一致的 460 × 440 等比例） -->
  <figure class="real-shot-card">
    <figcaption class="real-shot-cap">
      <span class="shot-badge">图 2</span>
      <span>弹出「草稿设置」→ 勾选 <strong>复制至草稿</strong> → 点底部 <strong>保存</strong></span>
    </figcaption>
    <div class="real-shot-stage">
      <svg viewBox="0 0 460 440" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="图2：剪映草稿设置弹窗，选择复制至草稿并点击保存">
        <!-- 弹窗外框 -->
        <rect x="8" y="8" width="444" height="424" rx="10" fill="#1D1E23" stroke="rgba(255,255,255,0.1)" stroke-width="1"/>
        <!-- 标题栏 -->
        <text x="24" y="31" fill="#E6E8F0" font-size="13.5" font-weight="600" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">草稿设置</text>
        <line x1="8" y1="42" x2="452" y2="42" stroke="rgba(255,255,255,0.07)"/>

        <!-- 属性 / 性能 顶部切换栏 -->
        <rect x="24" y="52" width="412" height="28" rx="6" fill="#25272F"/>
        <rect x="26" y="54" width="204" height="24" rx="5" fill="#464853"/>
        <text x="128" y="70" text-anchor="middle" fill="#FFFFFF" font-size="12.5" font-weight="600" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">属性</text>
        <text x="332" y="70" text-anchor="middle" fill="#8A8F9E" font-size="12.5" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">性能</text>

        <!-- 内层表单卡片 -->
        <rect x="24" y="88" width="412" height="252" rx="9" fill="#141519" stroke="rgba(255,255,255,0.05)"/>

        <g font-family="Segoe UI, Microsoft YaHei UI, sans-serif" font-size="12">
          <!-- 草稿名称 -->
          <text x="42" y="112" fill="#8C91A0">草稿名称</text>
          <rect x="128" y="97" width="286" height="22" rx="5" fill="#2A2C34"/>
          <text x="138" y="112" fill="#FFFFFF" font-weight="600">11月29日</text>

          <!-- 保存位置 -->
          <text x="42" y="138" fill="#8C91A0">保存位置</text>
          <text x="128" y="138" fill="#9CA1B0" font-size="11.5">C:/Users/.../draft/11月29日</text>

          <!-- 导入素材 -> 高亮「复制至草稿」 -->
          <text x="42" y="168" fill="#8C91A0">导入素材</text>

          <!-- 真实青色单选框 + 柔和外框高亮 -->
          <rect x="122" y="150" width="114" height="28" rx="7" fill="rgba(0,207,224,0.12)" stroke="#00D9EC" stroke-width="1.8"/>
          <circle cx="138" cy="164" r="6.5" fill="none" stroke="#00CFE0" stroke-width="1.8"/>
          <circle cx="138" cy="164" r="3" fill="#00CFE0"/>
          <text x="152" y="168" fill="#FFFFFF" font-size="12.5" font-weight="700">复制至草稿</text>

          <!-- 标注胶囊 ② -->
          <rect x="246" y="150" width="168" height="28" rx="14" fill="#0E2830" stroke="#00D9EC" stroke-width="1.6"/>
          <circle cx="261" cy="164" r="9.5" fill="#00CFE0"/>
          <text x="261" y="168" text-anchor="middle" fill="#061418" font-size="11.5" font-weight="800" font-family="Segoe UI, sans-serif">2</text>
          <text x="278" y="168" fill="#E6FCFF" font-size="12" font-weight="600">勾选「复制至草稿」</text>

          <!-- 保留在原有位置（未选） -->
          <circle cx="138" cy="192" r="6" fill="none" stroke="#5A5F6E" stroke-width="1.5"/>
          <text x="152" y="196" fill="#787D8C">保留在原有位置</text>

          <!-- 分割线 -->
          <line x1="42" y1="208" x2="414" y2="208" stroke="rgba(255,255,255,0.07)"/>

          <!-- 比例 / 分辨率 / 帧率 / 色彩空间 -->
          <text x="42" y="230" fill="#8C91A0">比例</text>
          <rect x="128" y="217" width="286" height="20" rx="5" fill="#25272F"/>
          <text x="138" y="231" fill="#D8DCE6" font-size="11.5">适应</text>
          <polyline points="398,225 402,229 406,225" fill="none" stroke="#8C91A0" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>

          <text x="42" y="256" fill="#8C91A0">分辨率</text>
          <rect x="128" y="243" width="286" height="20" rx="5" fill="#25272F"/>
          <text x="138" y="257" fill="#D8DCE6" font-size="11.5">适应</text>
          <polyline points="398,251 402,255 406,251" fill="none" stroke="#8C91A0" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>

          <text x="42" y="282" fill="#8C91A0">草稿帧率</text>
          <rect x="128" y="269" width="286" height="20" rx="5" fill="#25272F"/>
          <text x="138" y="283" fill="#D8DCE6" font-size="11.5">60.00帧/秒</text>
          <polyline points="398,277 402,281 406,277" fill="none" stroke="#8C91A0" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>

          <text x="42" y="308" fill="#8C91A0">色彩空间</text>
          <rect x="128" y="295" width="286" height="20" rx="5" fill="#25272F"/>
          <text x="138" y="309" fill="#D8DCE6" font-size="11.5">Rec.709 SDR</text>
          <polyline points="398,303 402,307 406,303" fill="none" stroke="#8C91A0" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>

          <!-- 自由层级 -->
          <text x="42" y="331" fill="#8C91A0">自由层级</text>
          <rect x="128" y="320" width="30" height="15" rx="7.5" fill="#1F3B40"/>
          <circle cx="150" cy="327.5" r="5" fill="#D8DCE6"/>
          <text x="168" y="331" fill="#C9961A" font-size="10.5">*自由层级开启后不可关闭。</text>
        </g>

        <!-- 标注胶囊 ③ 位于内层表单与底部按钮之间的独立留白区，零遮挡 -->
        <rect x="52" y="348" width="144" height="26" rx="13" fill="#18223D" stroke="#5B86F8" stroke-width="1.8"/>
        <circle cx="66" cy="361" r="9" fill="#5B86F8"/>
        <text x="66" y="365" text-anchor="middle" fill="#FFFFFF" font-size="11" font-weight="700" font-family="Segoe UI, sans-serif">3</text>
        <text x="82" y="365" fill="#FFFFFF" font-size="12" font-weight="600" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">最后点「保存」</text>
        <line x1="124" y1="374" x2="124" y2="384" stroke="#5B86F8" stroke-width="2" stroke-linecap="round"/>
        <polyline points="119,379 124,385 129,379" fill="none" stroke="#5B86F8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>

        <!-- 底部真实 50/50「保存」和「取消」按钮 -->
        <rect x="24" y="390" width="200" height="30" rx="6" fill="#00CFE0"/>
        <rect x="20" y="386" width="208" height="38" rx="9" fill="none" stroke="#5B86F8" stroke-width="2.2"/>
        <text x="124" y="410" text-anchor="middle" fill="#061418" font-size="13" font-weight="700" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">保存</text>

        <rect x="236" y="390" width="200" height="30" rx="6" fill="#464852"/>
        <text x="336" y="410" text-anchor="middle" fill="#D4D7E0" font-size="13" font-weight="600" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">取消</text>
      </svg>
    </div>
  </figure>
</div>
`;

export const STEP2_SVG = `
<svg viewBox="0 0 820 192" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="步骤二：使用本工具打包草稿为压缩包">
  <!-- 本软件窗口缩略示意 -->
  <g transform="translate(14, 14)">
    <rect width="530" height="164" rx="12" fill="#14151A" stroke="rgba(226,232,255,0.12)"/>
    <!-- 左栏 -->
    <rect width="166" height="164" rx="12" fill="#111216"/>
    <rect x="154" width="12" height="164" fill="#111216"/>
    <line x1="166" y1="0" x2="166" y2="164" stroke="rgba(226,232,255,0.07)"/>

    <text x="14" y="26" fill="#ECEEF4" font-size="12" font-weight="600" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">剪映草稿盒</text>
    <text x="14" y="54" fill="#6B7080" font-size="10.5" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">本机草稿</text>

    <!-- 选中草稿（带绿点） -->
    <rect x="10" y="64" width="146" height="32" rx="8" fill="#1F2027" stroke="rgba(226,232,255,0.18)"/>
    <circle cx="24" cy="80" r="3.5" fill="#34D399"/>
    <text x="35" y="84" fill="#FFFFFF" font-size="12" font-weight="600" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">11月29日</text>
    <circle cx="144" cy="80" r="9.5" fill="#527DF6"/>
    <text x="144" y="84" text-anchor="middle" fill="#FFFFFF" font-size="11" font-weight="700" font-family="Segoe UI, sans-serif">1</text>

    <text x="22" y="118" fill="#6F7484" font-size="11.5" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">9月13日</text>
    <text x="22" y="142" fill="#5D6270" font-size="11.5" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">9月12日</text>

    <!-- 右侧状态卡 + 打包按钮 -->
    <rect x="184" y="18" width="328" height="58" rx="10" fill="#181920" stroke="rgba(52,211,153,0.28)"/>
    <rect x="198" y="30" width="160" height="20" rx="10" fill="rgba(52,211,153,0.14)"/>
    <text x="278" y="44" text-anchor="middle" fill="#6EE7B7" font-size="11" font-weight="600" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">已开启「复制至草稿」</text>
    <text x="198" y="66" fill="#9498A6" font-size="11.5" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">可查看全部视频/音频/字幕/字体清单</text>

    <rect x="184" y="90" width="328" height="56" rx="10" fill="#191A22" stroke="rgba(226,232,255,0.14)"/>
    <text x="198" y="116" fill="#ECEEF4" font-size="12.5" font-weight="600" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">生成单个压缩包 (.zip)</text>
    <text x="198" y="134" fill="#7D8394" font-size="11" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">选择保存位置后一键打包</text>

    <rect x="378" y="102" width="120" height="32" rx="8" fill="#527DF6"/>
    <text x="438" y="122" text-anchor="middle" fill="#FFFFFF" font-size="12" font-weight="600" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">打包成压缩包</text>
    <circle cx="366" cy="118" r="9.5" fill="#527DF6"/>
    <text x="366" y="122" text-anchor="middle" fill="#FFFFFF" font-size="11" font-weight="700" font-family="Segoe UI, sans-serif">2</text>
  </g>

  <!-- 箭头 -->
  <g transform="translate(560, 82)">
    <line x1="2" y1="14" x2="38" y2="14" stroke="#5B86F8" stroke-width="2" stroke-linecap="round"/>
    <polyline points="30,7 39,14 30,21" fill="none" stroke="#5B86F8" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
  </g>

  <!-- 输出压缩包 -->
  <g transform="translate(614, 28)">
    <rect width="192" height="136" rx="14" fill="#181920" stroke="rgba(226,232,255,0.14)"/>
    <rect x="70" y="22" width="52" height="52" rx="12" fill="rgba(82,125,246,0.16)" stroke="rgba(82,125,246,0.4)"/>
    <text x="96" y="54" text-anchor="middle" fill="#B9CDFC" font-size="16" font-weight="700" font-family="Segoe UI, sans-serif">ZIP</text>
    <text x="96" y="96" text-anchor="middle" fill="#ECEEF4" font-size="12" font-weight="600" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">11月29日_工程包.zip</text>
    <text x="96" y="116" text-anchor="middle" fill="#8A90A0" font-size="11" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">U 盘 / 微信 / 网盘发给新电脑</text>
  </g>
</svg>
`;

export const STEP3_SVG = `
<svg viewBox="0 0 820 192" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="步骤三：在另一台电脑一键导入到剪映">
  <!-- B 电脑本工具导入页 -->
  <g transform="translate(14, 14)">
    <rect width="460" height="164" rx="12" fill="#14151A" stroke="rgba(226,232,255,0.12)"/>
    <text x="18" y="28" fill="#ECEEF4" font-size="12.5" font-weight="600" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">在另一台电脑打开本工具 → 切到「导入到剪映」</text>

    <!-- 选压缩包 -->
    <rect x="18" y="42" width="424" height="48" rx="9" fill="#181920" stroke="rgba(226,232,255,0.12)"/>
    <circle cx="38" cy="66" r="9.5" fill="#527DF6"/>
    <text x="38" y="70" text-anchor="middle" fill="#FFFFFF" font-size="11" font-weight="700" font-family="Segoe UI, sans-serif">1</text>
    <text x="58" y="63" fill="#ECEEF4" font-size="12" font-weight="600" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">选择收到的 .zip 压缩包</text>
    <text x="58" y="79" fill="#8A90A0" font-size="11" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">自动识别草稿、内置素材和本机剪映目录</text>
    <rect x="332" y="52" width="96" height="28" rx="7" fill="#23252F" stroke="rgba(226,232,255,0.16)"/>
    <text x="380" y="70" text-anchor="middle" fill="#ECEEF4" font-size="11.5" font-weight="600" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">选择压缩包</text>

    <!-- 一键导入 -->
    <rect x="18" y="102" width="424" height="48" rx="9" fill="#181920" stroke="rgba(226,232,255,0.12)"/>
    <circle cx="38" cy="126" r="9.5" fill="#527DF6"/>
    <text x="38" y="130" text-anchor="middle" fill="#FFFFFF" font-size="11" font-weight="700" font-family="Segoe UI, sans-serif">2</text>
    <text x="58" y="123" fill="#ECEEF4" font-size="12" font-weight="600" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">点击「一键导入到剪映」</text>
    <text x="58" y="139" fill="#8A90A0" font-size="11" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">自动放进剪映草稿箱，重名时自动保留两份</text>
    <rect x="314" y="112" width="114" height="28" rx="7" fill="#527DF6"/>
    <text x="371" y="130" text-anchor="middle" fill="#FFFFFF" font-size="11.5" font-weight="600" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">一键导入到剪映</text>
  </g>

  <!-- 箭头 -->
  <g transform="translate(490, 82)">
    <line x1="2" y1="14" x2="36" y2="14" stroke="#34D399" stroke-width="2" stroke-linecap="round"/>
    <polyline points="28,7 37,14 28,21" fill="none" stroke="#34D399" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
  </g>

  <!-- B 电脑剪映首页结果 -->
  <g transform="translate(542, 14)">
    <rect width="264" height="164" rx="12" fill="#17181E" stroke="rgba(52,211,153,0.34)"/>
    <text x="16" y="28" fill="#ECEEF4" font-size="12.5" font-weight="600" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">重新打开新电脑的剪映</text>

    <rect x="16" y="42" width="232" height="72" rx="9" fill="#1E2028" stroke="rgba(226,232,255,0.1)"/>
    <rect x="26" y="52" width="66" height="52" rx="6" fill="#2A2D38"/>
    <polygon points="54,68 54,88 70,78" fill="#6EE7B7"/>
    <text x="104" y="70" fill="#FFFFFF" font-size="13" font-weight="600" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">11月29日</text>
    <text x="104" y="88" fill="#8A90A0" font-size="11" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">首页第一个直接可见</text>

    <rect x="16" y="124" width="232" height="26" rx="13" fill="rgba(52,211,153,0.14)"/>
    <text x="132" y="141" text-anchor="middle" fill="#6EE7B7" font-size="11.5" font-weight="600" font-family="Segoe UI, Microsoft YaHei UI, sans-serif">点开直接播放剪辑 · 无需手动重链</text>
  </g>
</svg>
`;
