import openpyxl, json, sys, datetime
wb = openpyxl.load_workbook(sys.argv[1], data_only=True)
def disp(v):
    if v is None: return ''
    if isinstance(v, float) and v.is_integer(): return str(int(v))
    if isinstance(v, (datetime.datetime, datetime.date)): return v.strftime('%Y-%m-%d')
    return str(v)
out = {}
for name, ws in [('Registry', wb.worksheets[0]), ('Review', wb.worksheets[2])]:
    out[name] = [[disp(c) for c in r] for r in ws.iter_rows(values_only=True)]
json.dump(out, open(sys.argv[2], 'w'), ensure_ascii=False)
