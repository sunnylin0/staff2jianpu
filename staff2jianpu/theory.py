"""共用的五線譜調性與音階升降計算常數／函式。"""

SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6]  # F C G D A E B（字母索引 C=0）
FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3]   # B E A D G C F
KEY_TONIC: dict[int, tuple[int, str]] = {
    0: (0, 'C'), 1: (4, 'G'), 2: (1, 'D'), 3: (5, 'A'), 4: (2, 'E'),
    5: (6, 'B'), 6: (3, '#F'), 7: (0, '#C'),
    -1: (3, 'F'), -2: (6, 'bB'), -3: (2, 'bE'), -4: (5, 'bA'),
    -5: (1, 'bD'), -6: (4, 'bG'), -7: (0, 'bC'),
}


def key_alter(key: int) -> list[int]:
    """依調號（正數升記號數、負數降記號數）回傳 C..B 七音的升降記號陣列。"""
    alt = [0] * 7
    if key > 0:
        for letter_idx in SHARP_ORDER[:key]:
            alt[letter_idx] = 1
    elif key < 0:
        for letter_idx in FLAT_ORDER[:-key]:
            alt[letter_idx] = -1
    return alt
