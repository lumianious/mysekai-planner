"""Serve only ephemeral loopback inputs and pinned installed Three.js to an isolated headless Edge."""
import argparse
import functools
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import subprocess
import tempfile
import threading
import urllib.parse
import sys

here=Path(__file__).resolve().parent
max_asset_bytes=90_000_000

def output_file_sizes(job):
    output=Path(job['output']).resolve()
    try:
        receipt=json.loads((output/'conversion.json').read_text(encoding='utf-8'))
    except (OSError,ValueError):
        return []
    export=receipt.get('export',{})
    names=[export.get('model')]+[texture.get('file') for texture in export.get('textures',[])]
    sizes=[]
    for name in names:
        if not isinstance(name,str) or not name:
            continue
        path=(output/name).resolve()
        if not path.is_relative_to(output) or not path.is_file():
            sizes.append({'file':name,'size':None,'valid':False})
        else:
            size=path.stat().st_size
            sizes.append({'file':name,'size':size,'valid':0<size<max_asset_bytes})
    return sizes

class Handler(SimpleHTTPRequestHandler):
    def translate_path(self,url):
        raw=urllib.parse.urlparse(url).path
        for mount,path in mounts.items():
            if raw.startswith(mount):
                target=(path/urllib.parse.unquote(raw[len(mount):])).resolve()
                if target.is_relative_to(path):
                    return str(target)
        return str(here/'__missing__')
    def do_GET(self):
        if self.path=='/':
            self.send_response(200); self.send_header('Content-Type','text/html'); self.end_headers()
            self.wfile.write(('''<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
<script type="module">
try{
 const {validate}=await import('/local/validate.js');
 const results=[];
 for (const job of JOBS) {
   try {results.push(await validate(job));}
   catch(e){results.push({source:job.source,passed:false,error:String(e),stack:e.stack});}
 }
 await fetch('/results',{method:'POST',body:JSON.stringify(results)});
}catch(e){await fetch('/results',{method:'POST',body:JSON.stringify({error:String(e),stack:e.stack})});}
</script>'''.replace('JOBS',json.dumps(public_jobs))).encode())
        else:
            super().do_GET()
    def do_POST(self):
        if self.path!='/results':
            self.send_error(404);return
        results.append(json.loads(self.rfile.read(int(self.headers['Content-Length']))))
        self.send_response(204);self.end_headers()
        finished.set()
    def log_message(self,*args):
        pass

if __name__=='__main__':
    ap=argparse.ArgumentParser()
    ap.add_argument('jobs',type=Path)
    ap.add_argument('report',type=Path)
    ap.add_argument('--three',required=True,type=Path)
    ap.add_argument('--write-exports', action='store_true',help='Write export.json for runtime-valid jobs')
    ap.add_argument('--runtime-acceptance', action='store_true',
        help='Exit successfully when the FBXLoader runtime gate passes, while retaining strict parity results')
    ap.add_argument('--timeout',type=int,default=600)
    ap.add_argument('--edge',default=r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe')
    args=ap.parse_args()
    mounts={'/local/':here,'/three/':args.three.resolve()}
    public_jobs=[]
    for i,j in enumerate(json.loads(args.jobs.read_text(encoding='utf-8-sig'))):
        glb=Path(j['source']).resolve();out=Path(j['output']).resolve()
        mounts[f'/source/{i}/']=glb.parent;mounts[f'/output/{i}/']=out
        public_jobs.append({'source':f'/source/{i}/'+urllib.parse.quote(glb.name),'output':f'/output/{i}',
            'fileSizes':output_file_sizes(j)})
    finished=threading.Event();results=[]
    with ThreadingHTTPServer(('127.0.0.1',0),Handler) as server, tempfile.TemporaryDirectory(dir=here,ignore_cleanup_errors=True) as profile:
        threading.Thread(target=server.serve_forever,daemon=True).start()
        cmd=[args.edge,'--headless','--disable-gpu','--disable-extensions','--disable-background-networking','--no-first-run','--user-data-dir='+profile,f'http://127.0.0.1:{server.server_port}/']
        proc=subprocess.Popen(cmd,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        try:
            if not finished.wait(args.timeout):
                raise RuntimeError('Edge validation timed out')
        finally:
            proc.terminate();proc.wait(timeout=15);server.shutdown()
    report=results[0]
    args.report.write_text(json.dumps(report,indent=2),encoding='utf-8')
    if isinstance(report,dict):
        print(report);sys.exit(1)
    for job,row in zip(public_jobs,report):
        print(job['source'],'strict=',row.get('passed',False),'runtime=',row.get('runtimeValid',False),
            'misses=',row.get('parity',{}).get('misses'), 'error=',row.get('error'))
    if args.write_exports:
        for job,row in zip(json.loads(args.jobs.read_text(encoding='utf-8-sig')), report):
            if not row.get('runtimeValid',False):continue
            directory=Path(job['output'])
            export=json.loads((directory/'conversion.json').read_text(encoding='utf-8'))['export']
            export['directory']=job.get('directory',directory.name)
            for key in ('meshCount','bounds','hiddenNodes'):
                if row[key] is not None:export[key]=row[key]
            export['textures']=[{k:v for k,v in tex.items() if k in ('file','sha256','role')} for tex in export['textures']]
            (directory/'export.json').write_text(json.dumps(export,indent=2),encoding='utf-8')
    accepted=lambda row: row.get('runtimeValid',False) if args.runtime_acceptance else row.get('passed',False)
    sys.exit(0 if all(accepted(row) for row in report) else 1)


\n
