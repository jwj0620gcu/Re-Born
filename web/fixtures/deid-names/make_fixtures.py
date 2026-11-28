"""이름 띄어쓰기·대소문자 마스킹 수동 확인용 문서를 만든다.

모든 이름·내용은 지어낸 것이다(실제 사건·인물과 무관). 실제 사건 자료(cases/)는 쓰지 않는다.
실행: ../../../.venv/bin/python -I make_fixtures.py   (PyMuPDF 필요 — PDF·PNG용)
결과: 이 폴더에 01~05 파일. 무엇을 봐야 하는지는 README.md.
"""

from __future__ import annotations

import sys
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

HERE = Path(sys.argv[0]).resolve().parent
KO_FONT = "/System/Library/Fonts/Supplemental/AppleGothic.ttf"

DOCS: dict[str, list[str]] = {
    # 한글 이름: 라벨에서 찾은 이름을 띄어쓰기가 다른 곳에서도 가리는지
    "01_한글이름_띄어쓰기.docx": [
        "진술서",
        "성명: 홍길동",
        "국적: A국",
        "신청인 홍 길동은 A국에서 정치 활동을 하였다고 진술하였다.",
        "면담 당시 홍길 동이 제출한 자료는 2건이다.",
        "담당자는 홍 길 동의 주장을 다시 확인하였다.",
    ],
    # 외국인 이름: 띄어 쓴 라벨 값, 영문 대소문자·붙여쓰기·하이픈·쉼표, 일부만 쓴 이름
    "02_외국인이름_영문.pdf": [
        "난민면담 기록 (가상 예시)",
        "성명: 아무개 가나다 국적: A국",
        "Name: KIM GAJJA",
        "원고 아무개가나다는 귀국 시 위험을 주장하였다. 아무개  가나다의 진술은 일관되다.",
        "영문 표기: Kim Gajja / kim  gajja / KIMGAJJA / Kim-Gajja / KIM, GAJJA",
        "GAJJA 씨는 순서를 바꿔 Gajja Kim 으로도 적었다.",
        "Name: Mohammed Ali Hassan",
        "참고인 Mohammed Hassan은 HASSAN 씨와 같은 마을 출신이라고 하였다.",
    ],
    # 과하게 가리지 않는지: 다른 낱말 속 글자, 두 글자 이름을 띄운 글, 이름 꼴이 아닌 값
    "04_과탐지_확인.docx": [
        "과탐지 확인용 (아래 '그대로' 표시 부분은 가려지면 안 된다)",
        "Name: Ali Reza",
        "그대로: Alimony 라는 단어는 가리지 않는다. 이름 Reza 는 가린다.",
        "성명: 이수",
        "그대로: 이 수치는 높다.",
        "이름: 알 수 없음",
        "그대로: 원고(이하 신청인)는 주장한다.",
    ],
    # 알려진 한계: 라벨 없이 띄어 쓴 이름만 있으면 못 찾는다 (관형사 '이 사건'·'전 직장'과 구별 불가)
    "05_알려진한계_라벨없음.docx": [
        "알려진 한계 확인용",
        "신청인 홍 길동은 2019년 입국하였다.",
        "그대로: 원고 이 사건 처분은 위법하다. 신청인 전 직장에서 해고되었다.",
    ],
}

# 스캔본(OCR)에서 글자가 띄어 읽히는 경우 — 이미지로 만든다
SCAN_LINES = [
    "진 술 서",
    "성 명 : 홍 길 동",
    "국 적 : A국",
    "신청인 홍길동은 출석하여 진술하였다.",
]


def write_docx(path: Path, paras: list[str]) -> None:
    body = "".join(
        f'<w:p><w:r><w:t xml:space="preserve">{escape(p)}</w:t></w:r></w:p>' for p in paras
    )
    files = {
        "[Content_Types].xml": (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/word/document.xml" '
            'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
            "</Types>"
        ),
        "_rels/.rels": (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" '
            'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
            'Target="word/document.xml"/></Relationships>'
        ),
        "word/document.xml": (
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
            f"<w:body>{body}</w:body></w:document>"
        ),
    }
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        for name, xml in files.items():
            z.writestr(name, xml)


def write_pdf(path: Path, lines: list[str]) -> None:
    import pymupdf as fitz

    doc = fitz.open()
    page = doc.new_page()
    y = 72
    for line in lines:
        page.insert_text((60, y), line, fontsize=12, fontfile=KO_FONT, fontname="ko")
        y += 26
    doc.subset_fonts()  # 쓴 글자만 넣는다 (전체 한글 글꼴이면 15MB)
    doc.save(path, garbage=4, deflate=True)


def write_scan_png(path: Path, lines: list[str]) -> None:
    import pymupdf as fitz

    doc = fitz.open()
    page = doc.new_page(width=420, height=220)
    y = 50
    for line in lines:
        page.insert_text((40, y), line, fontsize=16, fontfile=KO_FONT, fontname="ko")
        y += 36
    page.get_pixmap(dpi=200).save(path)


def main() -> None:
    for name, paras in DOCS.items():
        out = HERE / name
        (write_pdf if name.endswith(".pdf") else write_docx)(out, paras)
        print("wrote", out.name)
    scan = HERE / "03_스캔OCR_글자띄움.png"
    write_scan_png(scan, SCAN_LINES)
    print("wrote", scan.name)


if __name__ == "__main__":
    main()
