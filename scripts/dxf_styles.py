"""SnapGIS layer styles for the streaming R2007 DXF writer."""
import math
import re

# DXF group 370 uses hundredths of a millimetre. Only standard pen sizes are legal.
PEN_SIZES = (5, 9, 13, 15, 18, 20, 25, 30, 35, 40, 50, 53, 60, 70, 80, 90, 100, 106, 120, 140, 158, 200, 211)
LINE_TYPES = {"solid": "CONTINUOUS", "dashed": "DASHED", "dotted": "DOTTED", "dash-dot": "DASHDOT"}
# In units of stroke width, matching cadastral-layers.ts. Negative segments are gaps.
PATTERNS = {"CONTINUOUS": (), "DASHED": (4, -2), "DOTTED": (1, -2), "DASHDOT": (4, -1.5, 1, -1.5)}


def pen_size(width):
    return min(PEN_SIZES, key=lambda pen: abs(pen - width * 10))


def valid_style(item):
    if not isinstance(item, dict):
        return False
    color, width, kind = (item.get(key) for key in ("color", "width", "lineType"))
    return (isinstance(color, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", color)
            and type(width) in (float, int) and 0.5 <= width <= 12
            and isinstance(kind, str) and kind in LINE_TYPES)


def drawing_styles(definitions, features):
    styles = {}
    if not isinstance(definitions, list):
        raise ValueError("Invalid layer list")
    for item in definitions:
        if not valid_style(item) or not isinstance(item.get("name"), str) or not item["name"].strip():
            raise ValueError("Invalid layer style")
        styles[item["name"]] = item
    # Older drawings have style fields only on the features. The catalog wins.
    for _, props in features:
        name = props.get("Layer")
        if isinstance(name, str) and name and name not in styles and valid_style(props):
            styles[name] = props
    return styles


def write_view(pairs, features):
    # Fit the opening model-space view and scale the dashes in *output* coordinates.
    # A nominal 1000-pixel view works for both angular coordinates and UTM metres.
    xmin = ymin = math.inf
    xmax = ymax = -math.inf
    for geom, _ in features:
        left, bottom, right, top = geom.bounds
        xmin, ymin = min(xmin, left), min(ymin, bottom)
        xmax, ymax = max(xmax, right), max(ymax, top)
    if not features:
        xmin = ymin = xmax = ymax = 0
    span = max(xmax - xmin, ymax - ymin) or 1
    height = 1.15 * span
    pairs(9, "$EXTMIN", 10, xmin, 20, ymin, 30, 0,
          9, "$EXTMAX", 10, xmax, 20, ymax, 30, 0,
          9, "$LWDISPLAY", 290, 1, 9, "$LTSCALE", 40, height / 1000,
          9, "$PLINEGEN", 70, 1)
    return (xmin + xmax) / 2, (ymin + ymax) / 2, height


def write_tables(pairs, layers, styles, view, handle):
    # Table heads and records need distinct handles in post-R12 files.
    def table(name, count):
        owner = handle()
        pairs(0, "TABLE", 2, name, 5, owner, 330, 0, 100, "AcDbSymbolTable", 70, count)
        return owner

    if view:
        x, y, height = view
        viewport = table("VPORT", 1)
        pairs(0, "VPORT", 5, handle(), 330, viewport, 100, "AcDbSymbolTableRecord",
              100, "AcDbViewportTableRecord", 2, "*Active", 70, 0,
              10, 0, 20, 0, 11, 1, 21, 1, 12, x, 22, y,
              16, 0, 26, 0, 36, 1, 17, 0, 27, 0, 37, 0, 40, height, 41, 1.34,
              42, 50, 71, 0, 72, 1000, 73, 1, 74, 3, 0, "ENDTAB")

    used = {"CONTINUOUS", *(LINE_TYPES[item["lineType"]] for item in styles.values())}
    types = ["BYBLOCK", "BYLAYER", *(name for name in PATTERNS if name in used)]
    linetypes = table("LTYPE", len(types))
    for name in types:
        pattern = PATTERNS.get(name, ())
        pairs(0, "LTYPE", 5, handle(), 330, linetypes, 100, "AcDbSymbolTableRecord",
              100, "AcDbLinetypeTableRecord", 2, name, 70, 0, 3, name,
              72, 65, 73, len(pattern), 40, sum(map(abs, pattern)))
        for length in pattern:
            pairs(49, length, 74, 0)
    pairs(0, "ENDTAB")

    layer_table = table("LAYER", min(len(layers), 32767))
    for name in layers:
        pairs(0, "LAYER", 5, handle(), 330, layer_table, 100, "AcDbSymbolTableRecord",
              100, "AcDbLayerTableRecord", 2, name, 70, 0, 62, 7)
        if name in styles:
            style = styles[name]
            pairs(420, int(style["color"][1:], 16), 6, LINE_TYPES[style["lineType"]],
                  370, pen_size(style["width"]))
        else:
            pairs(6, "CONTINUOUS")
    pairs(0, "ENDTAB")

    blocks = table("BLOCK_RECORD", 2)
    spaces = [(handle(), "*Model_Space"), (handle(), "*Paper_Space")]
    for owner, space in spaces:
        pairs(0, "BLOCK_RECORD", 5, owner, 330, blocks, 100, "AcDbSymbolTableRecord",
              100, "AcDbBlockTableRecord", 2, space, 70, 0, 280, 1, 281, 0)
    pairs(0, "ENDTAB", 0, "ENDSEC", 0, "SECTION", 2, "BLOCKS")
    for owner, space in spaces:
        pairs(0, "BLOCK", 5, handle(), 330, owner, 100, "AcDbEntity", 8, "0",
              100, "AcDbBlockBegin", 2, space, 70, 0, 10, 0, 20, 0, 30, 0, 3, space, 1, "",
              0, "ENDBLK", 5, handle(), 330, owner, 100, "AcDbEntity", 8, "0", 100, "AcDbBlockEnd")
    return spaces[0][0]
