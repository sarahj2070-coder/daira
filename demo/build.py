# يبني النسخة التجريبية في ملف واحد: demo/dist/index.html
import os
os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
idx = open('public/index.html').read(); css = open('public/style.css').read(); app = open('public/app.js').read()
match = open('src/match.js').read(); demo = open('public/demo.js').read(); qr = open('public/qr.js').read()
import base64
for f in ['readex-ar', 'lalezar-ar']:  # الخطوط داخل الملف نفسه، فتعمل النسخة التجريبية دون اتصال
    css = css.replace(f'url(/fonts/{f}.woff2)', 'url(data:font/woff2;base64,' + base64.b64encode(open(f'public/fonts/{f}.woff2', 'rb').read()).decode() + ')')
head = idx[:idx.index('</head>')]
for l in ['<link rel="manifest" href="/manifest.webmanifest">\n', '<link rel="icon" href="/icon.svg" type="image/svg+xml">\n', '<link rel="apple-touch-icon" href="/icon.svg">\n', '<link rel="stylesheet" href="/style.css">\n']:
    head = head.replace(l, '')
body = idx[idx.index('<body>') + 6:idx.index('<script src="/qr.js"></script>')]
js = lambda c: '<script>\n' + c.replace('</script', '<\\/script') + '\n</script>\n'
out = head + '<style>\n' + css + '\n</style>\n</head>\n<body>' + body + js(qr) + js('window.DAIRA_MATCH=(function(){var module={exports:{}};' + match + '\nreturn module.exports})();') + js(demo) + js(app) + '</body>\n</html>\n'
os.makedirs('demo/dist', exist_ok=True)
open('demo/dist/index.html', 'w').write(out)
print('built', len(out))
