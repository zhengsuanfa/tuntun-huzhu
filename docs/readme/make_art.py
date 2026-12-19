"""为豚豚互助 README 生成封面横幅（日/夜两版）和 6 张赛题预览卡。

用法：在仓库根目录运行
    python3 docs/readme/make_art.py . --fonts <字体目录>
需要 Pillow。字体目录里要有 MaShanZheng.ttf（马善政楷书）和 NotoSansSC-VF.ttf（思源黑体可变字重），
两者都是 SIL OFL 1.1，可从 github.com/googlefonts/mashanzheng 和 github.com/notofonts/noto-cjk 获取。
字体不放进仓库。

素材只用仓库里已有的图片：
  assets/img/il-map-full.png、assets/img/tt-*.png  豚豚形象和校园插图（仓库自带示意图）
  screenshots/NN/*.png                            各题应用截图（录于 2026-12-18～19）
配色取自 src/styles/tt.css 的设计变量。
"""
import argparse
import os

from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont

ap = argparse.ArgumentParser()
ap.add_argument('root')
ap.add_argument('--fonts', required=True)
args = ap.parse_args()

ROOT = args.root
OUT = os.path.join(ROOT, 'docs', 'readme')
os.makedirs(OUT, exist_ok=True)
BRUSH = os.path.join(args.fonts, 'MaShanZheng.ttf')
SANS = os.path.join(args.fonts, 'NotoSansSC-VF.ttf')


def brush(size):
    return ImageFont.truetype(BRUSH, size)


def sans(size, weight=400):
    f = ImageFont.truetype(SANS, size)
    f.set_variation_by_axes([weight])
    return f


def asset(*p):
    return os.path.join(ROOT, *p)


# src/styles/tt.css
INK = (21, 23, 42)          # --ink
INK2 = (58, 63, 82)         # --ink-2
INK3 = (107, 113, 131)      # --ink-3
BLUE = (47, 120, 250)       # --blue
BLUE_INK = (43, 95, 217)    # --blue-ink
BLUE_SOFT = (227, 237, 255)  # --blue-soft
GREEN = (31, 157, 91)       # --green
GREEN_SOFT = (221, 245, 231)  # --green-soft
BG_TOP = (221, 232, 253)    # --bg 起点
BG_BOT = (238, 243, 254)    # --bg 终点


def vgrad(w, h, top, bot):
    g = Image.new('RGB', (1, h))
    for y in range(h):
        t = y / max(1, h - 1)
        g.putpixel((0, y), tuple(round(top[i] + (bot[i] - top[i]) * t) for i in range(3)))
    return g.resize((w, h)).convert('RGBA')


def glow(card, cx, cy, r, color, alpha):
    layer = Image.new('RGBA', card.size, (0, 0, 0, 0))
    ImageDraw.Draw(layer).ellipse((cx - r, cy - r, cx + r, cy + r), fill=color + (alpha,))
    card.alpha_composite(layer.filter(ImageFilter.GaussianBlur(r * .45)))


def rounded(im, r):
    m = Image.new('L', im.size, 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, im.size[0] - 1, im.size[1] - 1), radius=r, fill=255)
    out = Image.new('RGBA', im.size, (0, 0, 0, 0))
    out.paste(im.convert('RGBA'), (0, 0), m)
    return out


def shadow(card, xy, size, r, color=(40, 80, 170), alpha=60, blur=18, dy=14):
    sh = Image.new('RGBA', (size[0] + 120, size[1] + 120), (0, 0, 0, 0))
    ImageDraw.Draw(sh).rounded_rectangle((60, 60 + dy, 60 + size[0], 60 + dy + size[1]), radius=r, fill=color + (alpha,))
    card.alpha_composite(sh.filter(ImageFilter.GaussianBlur(blur)), (xy[0] - 60, xy[1] - 60))


def spaced(d, xy, text, font, fill, gap):
    x, y = xy
    for ch in text:
        d.text((x, y), ch, font=font, fill=fill)
        x += d.textlength(ch, font=font) + gap
    return x


def seal(d, x, y, s, bg, fg):
    d.rounded_rectangle((x, y, x + s, y + s), radius=int(s * .22), fill=bg)
    f = brush(int(s * .74))
    w = d.textlength('豚', font=f)
    d.text((x + (s - w) / 2, y + s * .08), '豚', font=f, fill=fg)


def save(im, name):
    im.convert('RGB').save(os.path.join(OUT, name), quality=85, optimize=True, progressive=True)


# ---------- 封面横幅 ----------
BW, BH = 1252, 370


def banner(dst, night):
    if night:
        card = vgrad(BW, BH, (14, 24, 58), (24, 42, 96))
        glow(card, 1050, 190, 230, (70, 130, 250), 90)
        glow(card, 230, 120, 200, (60, 100, 220), 40)
        title_c, sub_c, tag_c, note_c = (236, 242, 255), (214, 226, 252), (160, 190, 250), (150, 166, 206)
        seal_bg, seal_fg = BLUE, (255, 255, 255)
        frame_line = (120, 160, 240, 120)
    else:
        card = vgrad(BW, BH, BG_TOP, BG_BOT)
        glow(card, 1050, 190, 230, (255, 255, 255), 150)
        title_c, sub_c, tag_c, note_c = BLUE_INK, INK, BLUE_INK, INK3
        seal_bg, seal_fg = BLUE, (255, 255, 255)
        frame_line = (255, 255, 255, 230)

    # 右侧：校园插图做成圆角卡片
    m = Image.open(asset('assets/img/il-map-full.png')).convert('RGB')
    mh = 318
    m = m.resize((round(m.size[0] * mh / m.size[1]), mh), Image.LANCZOS)
    if night:
        m = ImageEnhance.Brightness(m).enhance(.88)
    mx, my = BW - m.size[0] - 64, (BH - mh) // 2
    shadow(card, (mx, my), m.size, 30, (10, 20, 60) if night else (40, 80, 170), 110 if night else 55)
    card.alpha_composite(rounded(m, 30), (mx, my))
    d = ImageDraw.Draw(card)
    d.rounded_rectangle((mx, my, mx + m.size[0] - 1, my + mh - 1), radius=30, outline=frame_line, width=3)

    # 豚豚：叠在插图左下。插图自带浅蓝底，先垫一张同色圆角卡，免得露出方边
    tt = Image.open(asset('assets/img/tt-bubble.png')).convert('RGBA')
    tx, ty = mx - 150, my + mh - tt.size[1] - 8
    pad = 10
    box = (tx - pad, ty - pad, tx + tt.size[0] + pad, ty + tt.size[1] + pad)
    shadow(card, box[:2], (box[2] - box[0], box[3] - box[1]), 28,
           (10, 20, 60) if night else (40, 80, 170), 120 if night else 50)
    d = ImageDraw.Draw(card)
    d.rounded_rectangle(box, radius=28, fill=(232, 240, 254), outline=frame_line, width=3)
    card.alpha_composite(tt, (tx, ty))

    d = ImageDraw.Draw(card)
    x0 = 72
    f_title = brush(138)
    d.text((x0, 34), '豚豚互助', font=f_title, fill=title_c)
    tw = d.textlength('豚豚互助', font=f_title)
    seal(d, x0 + tw + 16, 58, 52, seal_bg, seal_fg)
    spaced(d, (x0 + 4, 196), '说一句话，豚豚替你找同学帮忙', sans(32, 560), sub_c, 4)
    spaced(d, (x0 + 4, 252), '找人 · 隐私 · 担保 · 信用 · 匹配 · 日记', sans(22, 420), tag_c, 2)
    d.text((x0 + 4, 306), 'SAIG 黑客松 · 赛题 #11–#16　｜　只用虚拟积分，24 位同学均为虚构',
           font=sans(16, 400), fill=note_c)
    save(card, dst)


banner('banner-light.jpg', False)
banner('banner-dark.jpg', True)


# ---------- 预览卡 ----------
CW, CH = 1600, 900
PHONE_RATIO = 1688 / 780     # 手机截图原始比例；长截图从顶部裁出这一屏，不缩放变形


def phone(card, path, h, xy, r=40, border=10):
    im = Image.open(asset(path)).convert('RGB')
    w0 = im.size[0]
    im = im.crop((0, 0, w0, min(im.size[1], round(w0 * PHONE_RATIO))))
    w = round(im.size[0] * h / im.size[1])
    im = im.resize((w, h), Image.LANCZOS)
    fw, fh = w + border * 2, h + border * 2
    shadow(card, xy, (fw, fh), r + border, alpha=70, blur=22, dy=18)
    frame = Image.new('RGBA', (fw, fh), (0, 0, 0, 0))
    ImageDraw.Draw(frame).rounded_rectangle((0, 0, fw - 1, fh - 1), radius=r + border, fill=(26, 34, 62))
    frame.alpha_composite(rounded(im, r), (border, border))
    card.alpha_composite(frame, xy)
    return fw, fh


def desktop(card, path, w, xy, r=18):
    im = Image.open(asset(path)).convert('RGB')
    im = im.resize((w, round(im.size[1] * w / im.size[0])), Image.LANCZOS)
    shadow(card, xy, im.size, r, alpha=60)
    card.alpha_composite(rounded(im, r), xy)
    d = ImageDraw.Draw(card)
    d.rounded_rectangle((xy[0], xy[1], xy[0] + im.size[0] - 1, xy[1] + im.size[1] - 1), radius=r,
                        outline=(255, 255, 255, 255), width=3)
    return im.size


CARDS = [
    ('11', '找人带饭', '豚豚帮我找人带饭：A2A 互助单全流程', '说一句话，豚豚按协议找同学谈好',
     ['自定义协议 tuntun-a2a/1.0，21 种消息类型', '5 类决定必须带主人授权 owner_ok', '每句话标来源：SAIG 或模板'],
     'SAIG qwen4-max · 理解一句话、按性格说话', 'tt-cheer.png',
     ('desktop', 'screenshots/11/05-三只豚豚同时在线演示台.png'), 'screenshots/11/03-两只豚豚协商并问主人.png'),
    ('12', '隐私边界', '主人授权和隐私边界', '主人逐项授权，豚豚只说允许说的',
     ['4 项可以说、5 项不能说、3 类先问主人', '提示词里没有隐私值，发出前多道校验', '真实 SAIG 作答 22 轮，泄露 0 次'],
     'SAIG qwen4-max · 隐私回复，代码后置校验', 'tt-peek.png',
     'screenshots/12/01-授权设置.png', 'screenshots/12/02-套话测试.png'),
    ('13', '担保结算', '互助单担保结算（沙盒）', '下单冻结、收货放款，全校账本对平',
     ['超时由服务端自动退回，实测只晚 0.1 秒', '争议转人工复核，去向不预选', '单笔上限 50 积分，7 条不变量随时校验'],
     'SAIG qwen4-max · 填单、问答、争议参谋', 'tt-starhug.png',
     'screenshots/13/01-担保结算台.png', 'screenshots/13/05-总账本对平与限额.png'),
    ('14', '互评信用', '互评与信用规则', '信用分公式全公开，可以手算',
     ['20 + 37.1 + 33.5 − 3 = 87.6，记 88 分', '识别互刷、刷分环、短时集中好评', '线索不是结论，停用前须人工核实'],
     'SAIG qwen4-max · 解释信用分、复核参谋', 'tt-star.png',
     'screenshots/14/01-我的信用.png', 'screenshots/14/04-刷分识别.png'),
    ('15', '需求匹配', '需求匹配：派给最合适的几个豚豚', '每轮最多问 3 位，没人接再扩大范围',
     ['距离 30% · 时间 20% · 意愿 35% · 信用 15%', '500 米 → 800 米 → 全校，最多 6 轮', '同一随机种子重算，结果完全一致'],
     'SAIG qwen4-max · 每轮候选人推荐理由', 'tt-wave.png',
     'screenshots/15/03-扩大范围有人接.png', 'screenshots/15/04-完整排序.png'),
    ('16', '性格日记', '豚豚性格与「豚豚日记」', '三种性格只改口吻，不改事实',
     ['性格判别器自测 656/656 判对', '日记 20 项事实核对全过才保存', '一键生成 1500×2400 分享图'],
     'SAIG qwen4-max · 按性格重写日记', 'tt-bubble.png',
     'screenshots/16/01-选择性格.png', 'screenshots/16/04-日记详情与核对.png'),
]

for no, title, full, sub, bullets, chip, mascot, main, second in CARDS:
    card = vgrad(CW, CH, BG_TOP, BG_BOT)
    glow(card, 1150, 450, 420, (255, 255, 255), 120)
    d = ImageDraw.Draw(card)

    # 左栏（整体下移 Y 像素，和右侧截图的视觉重心对齐）
    x, Y = 72, 40
    d.rounded_rectangle((x, 84 + Y, x + 92, 126 + Y), radius=21, fill=BLUE)
    d.text((x + 17, 88 + Y), f'#{no}', font=sans(26, 700), fill='white')
    d.text((x + 108, 90 + Y), full, font=sans(22, 500), fill=INK3)
    d.text((x - 4, 150 + Y), title, font=brush(104), fill=BLUE_INK)
    tw = d.textlength(title, font=brush(104))
    # 豚豚贴纸：插图自带浅蓝底，放进和应用里一样的浅色圆角卡，不露方边；只缩小不放大
    tt = Image.open(asset('assets/img', mascot)).convert('RGBA')
    if tt.size[1] > 118:
        tt = tt.resize((round(tt.size[0] * 118 / tt.size[1]), 118), Image.LANCZOS)
    pad = 8
    sw, sh_ = tt.size[0] + pad * 2, tt.size[1] + pad * 2
    sx, sy = round(x + tw + 22), 150 + Y + 72 - sh_ // 2
    shadow(card, (sx, sy), (sw, sh_), 22, alpha=45, blur=14, dy=8)
    d = ImageDraw.Draw(card)
    d.rounded_rectangle((sx, sy, sx + sw - 1, sy + sh_ - 1), radius=22, fill=(236, 242, 254), outline=(255, 255, 255), width=3)
    card.alpha_composite(tt, (sx + pad, sy + pad))
    d = ImageDraw.Draw(card)
    d.text((x, 290 + Y), sub, font=sans(27, 600), fill=INK)
    y = 356 + Y
    for b in bullets:
        d.ellipse((x + 2, y + 13, x + 12, y + 23), fill=BLUE)
        d.text((x + 26, y), b, font=sans(22, 400), fill=INK2)
        y += 50
    cf = sans(20, 600)
    cw = d.textlength(chip, font=cf)
    d.rounded_rectangle((x, 540 + Y, x + cw + 52, 582 + Y), radius=21, fill=GREEN_SOFT, outline=(160, 214, 178))
    d.ellipse((x + 18, 556 + Y, x + 28, 566 + Y), fill=GREEN)
    d.text((x + 38, 548 + Y), chip, font=cf, fill=(22, 110, 60))
    d.text((x, CH - 52), f'截图来自本仓库 screenshots/{no}（录于 2026-12-18～19）· 同学均为虚构 · 数据均为模拟',
           font=sans(15, 400), fill=(120, 128, 150))

    # 右侧截图
    if isinstance(main, tuple):          # #11：桌面演示台 + 手机叠在右下
        desktop(card, main[1], 860, (680, 92))
        phone(card, second, 500, (1300, 330), r=34, border=9)
    else:                                # 两部手机，错开摆放
        phone(card, main, 660, (800, 90))
        phone(card, second, 660, (1185, 140))
    save(card, f'preview-{no}.jpg')

print(sorted(f for f in os.listdir(OUT) if f.endswith('.jpg')))
