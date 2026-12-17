import sys, numpy as np, librosa
from scipy.signal import butter, sosfilt
for spec in sys.argv[1:]:
    name,bpm=spec.split(':'); bpm=float(bpm); T=60/bpm
    y,sr=librosa.load(name,sr=None,mono=True)
    env=librosa.onset.onset_strength(y=y,sr=sr); tm=librosa.times_like(env,sr=sr)
    sos=butter(4,[40,160],btype='band',fs=sr,output='sos'); kenv=librosa.onset.onset_strength(y=sosfilt(sos,y),sr=sr)
    best=None
    for ph in np.arange(0,T,0.005):
        g=np.arange(ph,tm[-1],T); idx=np.searchsorted(tm,g).clip(0,len(tm)-1); sc=env[idx].mean()
        if best is None or sc>best[1]: best=(ph,sc)
    ph=best[0]; g=np.arange(ph,tm[-1],T); idx=np.searchsorted(tm,g).clip(0,len(tm)-1)
    # onset peaks near grid
    on=librosa.onset.onset_detect(onset_envelope=env,sr=sr,units='time')
    err=[min(abs(on-t)) for t in g]; match=np.mean(np.array(err)<0.03)
    ks=kenv[idx]; top=np.argsort(-ks)[:10]
    print(f"{name} bpm {bpm} phase {ph:.3f}s grid-match {match*100:.0f}% top kick beats {sorted(top.tolist())}")
