#!/usr/bin/env python3
"""Verify owner-exported Cookbook ZIP locally without exposing recipe contents."""
import hashlib, json, os, re, sys, zipfile
from pathlib import PurePosixPath

def verify(path):
    sha=hashlib.sha256()
    with open(path,'rb') as f:
        for b in iter(lambda:f.read(1024*1024),b''): sha.update(b)
    size=os.stat(path).st_size
    with zipfile.ZipFile(path) as z:
        infos=z.infolist()
        names=[i.filename for i in infos]
        if len(names)!=len(set(names)): raise ValueError('duplicate ZIP entry')
        if len(names)>20000: raise ValueError('too many ZIP entries')
        for i in infos:
            p=PurePosixPath(i.filename)
            if i.is_dir() or p.is_absolute() or any(x in i.filename for x in ('\\','\x00')) or '..' in p.parts or i.flag_bits&1: raise ValueError('unsafe ZIP entry')
        if sum(x.file_size for x in infos)>400*1024*1024: raise ValueError('expanded ZIP exceeds limit')
        if z.testzip() is not None: raise ValueError('ZIP CRC check failed')
        if not {'recipes.json','recipes.md'}.issubset(names): raise ValueError('missing recipe manifest')
        d=json.loads(z.read('recipes.json'))
        if d.get('schemaVersion')!=1 or not all(isinstance(d.get(k),list) for k in ('recipes','archive','cookEvents','tags')): raise ValueError('unsupported manifest')
        cards=d['recipes']+d['archive'];ids=set();photos=set();valid_id=re.compile(r'^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$')
        for r in cards:
            rid=r.get('id','')
            if not valid_id.fullmatch(rid) or rid in ids or not isinstance(r.get('title'),str) or not isinstance(r.get('revision'),int): raise ValueError('invalid recipe identity')
            ids.add(rid)
            if r.get('photo'):
                p=r['photo'].get('url','')
                if not re.fullmatch(r'photos/'+rid+r'\.(jpg|png|webp)',p) or p not in names: raise ValueError('missing or invalid recipe photo')
                photos.add(p)
        if set(names)!=photos|{'recipes.json','recipes.md'}: raise ValueError('unexpected or unreferenced ZIP entry')
        events=set()
        for v in d['cookEvents']:
            if v.get('recipeId') not in ids or not isinstance(v.get('eventId'),str) or v['eventId'] in events: raise ValueError('invalid cook history reference')
            events.add(v['eventId'])
        # Current restore limits; a larger valid backup is preserved but flagged for operator attention.
        recovery=d.get('recovery') or {}
        within=(size<=40*1024*1024 and len(cards)<=500 and len(events)<=20000 and len(d['tags'])<=5000
                and len(recovery.get('submissions',[]))<=20000 and len(recovery.get('clearedSubmissionKeys',[]))<=20000
                and all(i.compress_type==zipfile.ZIP_STORED and i.flag_bits==0x800 and i.file_size<=(10 if i.filename.startswith('photos/') else 20)*1024*1024 for i in infos))
        return dict(bytes=size,sha256=sha.hexdigest(),active=len(d['recipes']),archived=len(d['archive']),photos=len(photos),cookEvents=len(events),tags=len(d['tags']),schemaVersion=d['schemaVersion'],recoveryVersion=(d.get('recovery') or {}).get('version'),withinRestoreLimits=within)
if __name__=='__main__':
    try: print(json.dumps(verify(sys.argv[1])))
    except Exception as e:
        # Don't print paths, filenames, recipe data or sensitive content.
        print('Backup invalid: '+type(e).__name__,file=sys.stderr);sys.exit(1)
