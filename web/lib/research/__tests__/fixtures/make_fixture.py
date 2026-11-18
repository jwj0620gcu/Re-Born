"""테스트용 PDF 생성기 (pymupdf). 실행: .venv/bin/python -I web/lib/research/__tests__/fixtures/make_fixture.py
머리말·꼬리말·쪽 번호, 쪽 걸침 문단, 각주(작은 글자), 하이픈 분철, 소제목을 담는다. 실제 COI 문서가 아닌 합성 문장이다."""
from pathlib import Path
import pymupdf

OUT = Path(__file__).resolve().parent / "layout.pdf"
doc = pymupdf.open()
W, H = 595, 842
LEFT, WIDTH = 72, 451


def header_footer(page, n):
    page.insert_text((LEFT, 30), "Sample Country Report 2019 - Synthetic Fixture", fontsize=8)
    page.insert_text((W / 2, H - 25), str(n), fontsize=8)


def para(page, y, text, size=11, lead=1.35):
    rect = pymupdf.Rect(LEFT, y, LEFT + WIDTH, H - 70)
    rc = page.insert_textbox(rect, text, fontsize=size, lineheight=lead, align=0)
    # insert_textbox는 남은 높이를 돌려준다(음수면 넘침)
    used = rect.height - rc
    return y + used + size * 1.2


p1 = doc.new_page(width=W, height=H)
header_footer(p1, 1)
y = 70
y = para(p1, y, "Section 1. Arbitrary Arrest or Detention", size=14)
y = para(p1, y, "Authorities arrested members of the opposition party during the period under review. "
         "Observers reported that detainees were held without charge for several weeks and that families were not informed of their whereabouts.")
y = para(p1, y, "Human rights organizations documented at least twelve cases in which supporters were detained after attending rallies. "
         "The government denied that the detentions were politically motivated.")
# 쪽 하단에 걸치도록 긴 문단을 만들고, 남는 부분을 다음 쪽에 이어 쓴다
first_half = ("Police in several provinces reportedly used excessive force to disperse demonstrations, and witnesses described beatings of participants who were "
              "subsequently transported to")
rect = pymupdf.Rect(LEFT, 680, LEFT + WIDTH, 750)
p1.insert_textbox(rect, first_half, fontsize=11, lineheight=1.35)
p1.insert_text((LEFT, 772), "1 Synthetic footnote text citing an interview conducted for this fixture.", fontsize=7)

p2 = doc.new_page(width=W, height=H)
header_footer(p2, 2)
y = 70
y = para(p2, y, "unofficial detention facilities where they were questioned about their political affiliations and contacts abroad.")
y = para(p2, y, "Returnees who had sought asylum abroad faced questioning at the airport, according to reports, and some were sum-\nmoned again by security officials.")
y = para(p2, y, "Section 2. Freedom of Movement", size=14)
y = para(p2, y, "The law provides for freedom of internal movement, and the government generally respected this right.")
doc.save(OUT)
print(OUT)

# 같은 쪽 안에서 문장 중간에 큰 줄 간격으로 끊긴 문단 (인용 블록·각주 번호로 벌어진 경우 재현)
doc2 = pymupdf.open()
p = doc2.new_page(width=W, height=H)
p.insert_textbox(pymupdf.Rect(LEFT, 100, LEFT + WIDTH, 140), "A 2018 report noted that converts who publicly disclose their conversion", fontsize=11)
p.insert_textbox(pymupdf.Rect(LEFT, 170, LEFT + WIDTH, 200), "may face serious problems.", fontsize=11)
p.insert_textbox(pymupdf.Rect(LEFT, 230, LEFT + WIDTH, 270), "Separate paragraph that starts with a capital letter.", fontsize=11)
doc2.save(Path(__file__).resolve().parent / "split.pdf")

# 위첨자 각주 번호가 단어 바로 뒤에 붙은 줄
doc3 = pymupdf.open()
p = doc3.new_page(width=W, height=H)
tw = pymupdf.TextWriter(p.rect)
font = pymupdf.Font("helv")
x, y = LEFT, 120
tw.append((x, y), "Most converts meet in house-churches in Iran", font=font, fontsize=11)
x2 = x + font.text_length("Most converts meet in house-churches in Iran", fontsize=11)
tw.append((x2, y - 4), "830", font=font, fontsize=6)
x3 = x2 + font.text_length("830", fontsize=6)
tw.append((x3 + 3, y), "including ethnic Armenian Christians.", font=font, fontsize=11)
tw.write_text(p)
doc3.save(Path(__file__).resolve().parent / "superscript.pdf")

# 7% 띠보다 아래(약 9%)에 있는 반복 머리말 + 쪽을 넘는 문단
doc4 = pymupdf.open()
for n in range(1, 5):
    p = doc4.new_page(width=W, height=H)
    p.insert_text((LEFT, 75), f"{50 + n} | ANNUAL HUMAN RIGHTS REPORT 2014", fontsize=9)
    if n == 1:
        p.insert_textbox(pymupdf.Rect(LEFT, 680, LEFT + WIDTH, 760), "The main opposition alliance led by the party", fontsize=11)
    elif n == 2:
        p.insert_textbox(pymupdf.Rect(LEFT, 100, LEFT + WIDTH, 160), "boycotted the parliamentary elections, and violence was reported in many districts.", fontsize=11)
    else:
        p.insert_textbox(pymupdf.Rect(LEFT, 100, LEFT + WIDTH, 160), f"Body paragraph on page {n} with a complete sentence.", fontsize=11)
doc4.save(Path(__file__).resolve().parent / "running_header.pdf")
