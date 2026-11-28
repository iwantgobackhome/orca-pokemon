"""Small hand-lettered Hangul for the contact sheets, independent of installed fonts."""

from PIL import ImageDraw


# Strokes on a 5 x 5 square. Repeated consonants and compound vowels combine them.
STROKES = {
    "ㄱ": ["004044"], "ㄴ": ["000444"], "ㄷ": ["40000444"], "ㄹ": ["004042020444"],
    "ㅁ": ["0040440400"], "ㅂ": ["00044440", "0242"], "ㅅ": ["202204", "2244"],
    "ㅇ": ["103041433414030110"], "ㅈ": ["0040", "202204", "2244"],
    "ㅊ": ["1020", "0141", "212304", "2344"], "ㅋ": ["004044", "0242"],
    "ㅌ": ["40000444", "0242"], "ㅍ": ["0040", "1014", "3034", "0444"],
    "ㅎ": ["1030", "0141", "12324334140312"],
    "ㅏ": ["2024", "2242"], "ㅑ": ["2024", "2141", "2343"],
    "ㅓ": ["2024", "0222"], "ㅕ": ["2024", "0121", "0323"],
    "ㅗ": ["2023", "0343"], "ㅛ": ["1013", "3033", "0343"],
    "ㅜ": ["0141", "2124"], "ㅠ": ["0141", "1114", "3134"],
    "ㅡ": ["0242"], "ㅣ": ["2024"],
}
PARTS = {
    "ㄲ":"ㄱㄱ", "ㄳ":"ㄱㅅ", "ㄵ":"ㄴㅈ", "ㄶ":"ㄴㅎ", "ㄸ":"ㄷㄷ", "ㄺ":"ㄹㄱ",
    "ㄻ":"ㄹㅁ", "ㄼ":"ㄹㅂ", "ㄽ":"ㄹㅅ", "ㄾ":"ㄹㅌ", "ㄿ":"ㄹㅍ", "ㅀ":"ㄹㅎ",
    "ㅃ":"ㅂㅂ", "ㅄ":"ㅂㅅ", "ㅆ":"ㅅㅅ", "ㅉ":"ㅈㅈ", "ㅐ":"ㅏㅣ", "ㅔ":"ㅓㅣ",
    "ㅒ":"ㅑㅣ", "ㅖ":"ㅕㅣ",
}
MIXED = {"ㅘ":"ㅗㅏ", "ㅙ":"ㅗㅐ", "ㅚ":"ㅗㅣ", "ㅝ":"ㅜㅓ", "ㅞ":"ㅜㅔ", "ㅟ":"ㅜㅣ", "ㅢ":"ㅡㅣ"}
INITIAL = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"
MEDIAL = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ"
FINAL = " ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ"


def jamo(draw, ch, x, y, w, h, color):
    if ch in PARTS:
        a, b = PARTS[ch]
        half = (w-1)//2
        jamo(draw, a, x, y, half, h, color)
        jamo(draw, b, x+half+1, y, w-half-1, h, color)
        return
    for stroke in STROKES[ch]:
        coords = [(x+(int(i)*(w-1)+2)//4, y+(int(j)*(h-1)+2)//4)
                for i, j in zip(stroke[::2], stroke[1::2])]
        draw.line(coords, fill=color)


def lettering(image, center, top, message, color):
    widths = [5 if ch == " " else 14 for ch in message]
    x = center-sum(widths)//2
    draw = ImageDraw.Draw(image)
    for ch, width in zip(message, widths):
        if ch != " ":
            code = ord(ch)-0xac00
            initial = INITIAL[code//588]
            vowel = MEDIAL[code//28%21]
            final = FINAL[code%28]
            high = 9 if final != " " else 13
            if vowel in MIXED:
                low, right = MIXED[vowel]
                jamo(draw, initial, x+1, top, 6, high-3, color)
                jamo(draw, low, x, top+high-4, 8, 4, color)
                jamo(draw, right, x+8, top, 5, high, color)
            elif vowel in "ㅗㅛㅜㅠㅡ":
                jamo(draw, initial, x+2, top, 8, high-4, color)
                jamo(draw, vowel, x, top+high-4, 12, 4, color)
            else:
                jamo(draw, initial, x, top+1, 7, high-1, color)
                jamo(draw, vowel, x+8, top, 5, high, color)
            if final != " ":
                jamo(draw, final, x+2, top+10, 9, 5, color)
        x+=width
