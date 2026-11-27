import pathlib

p = pathlib.Path("/home/z/my-project/scripts/v345-tests.ts")
s = p.read_text()
old = 'check("دخول المالك الاختباري → 200", r.status === 200);'
new = 'check("دخول المالك الاختباري → 200", r.status === 200, `status=${r.status} body=${JSON.stringify(await r.json().catch(() => null)).slice(0, 120)}`);'
assert old in s, "owner login check"
s = s.replace(old, new)
p.write_text(s)
print("debug added to main copy")
