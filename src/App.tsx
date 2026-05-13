import React, { useState, useEffect, useRef } from 'react';
import JSZip from 'jszip';
import { 
  Play, 
  Pause, 
  Download, 
  Trash2, 
  GripVertical, 
  Volume2, 
  Mic, 
  Languages, 
  CheckCircle2, 
  XCircle, 
  Scissors, 
  Combine,
  Loader2,
  RefreshCw,
  FileText,
  Copy
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import WaveSurfer from 'wavesurfer.js';
import RegionsPlugin from 'wavesurfer.js/dist/plugins/regions.js';
import { v4 as uuidv4 } from 'uuid';
import { 
  DndContext, 
  closestCenter, 
  KeyboardSensor, 
  PointerSensor, 
  useSensor, 
  useSensors,
  DragEndEvent
} from '@dnd-kit/core';
import { 
  arrayMove, 
  SortableContext, 
  sortableKeyboardCoordinates, 
  verticalListSortingStrategy,
  useSortable
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { cn } from './lib/utils';
import { TTSSettings, Generation } from './types';

const DEFAULT_SETTINGS: TTSSettings = {
  temperature: 0.75,
  length_penalty: 1,
  repetition_penalty: 5,
  top_k: 50,
  top_p: 0.85,
  speed: 1,
  enable_text_splitting: true,
};

export default function App() {
  const [backendUrl, setBackendUrl] = useState(() => localStorage.getItem('backend_url') || 'http://192.168.1.108:8024');
  const [voices, setVoices] = useState<string[]>([]);
  const [languages, setLanguages] = useState<Record<string, string>>({});
  const [settings, setSettings] = useState<TTSSettings>(() => {
    const saved = localStorage.getItem('tts_settings');
    return saved ? JSON.parse(saved) : DEFAULT_SETTINGS;
  });
  const [selectedVoice, setSelectedVoice] = useState(() => localStorage.getItem('selected_voice') || '');
  const [selectedLang, setSelectedLang] = useState(() => localStorage.getItem('selected_lang') || '');
  const [projectName, setProjectName] = useState(() => localStorage.getItem('project_name') || 'Untitled Project');
  const [scratchpad, setScratchpad] = useState(() => localStorage.getItem('scratchpad') || '');
  const [inputText, setInputText] = useState('');
  const [generations, setGenerations] = useState<Generation[]>([]);
  const [globalVolume, setGlobalVolume] = useState(() => {
    const saved = localStorage.getItem('global_volume');
    return saved ? parseFloat(saved) : 1;
  });
  const [isGenerating, setIsGenerating] = useState(false);
  const [isConcatenating, setIsConcatenating] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isPreviewStale, setIsPreviewStale] = useState(true);
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
  const globalPreviewWaveSurfer = useRef<WaveSurfer | null>(null);
  const globalPreviewContainerRef = useRef<HTMLDivElement>(null);

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  // Persistence effects
  useEffect(() => {
    localStorage.setItem('backend_url', backendUrl);
  }, [backendUrl]);

  useEffect(() => {
    localStorage.setItem('selected_voice', selectedVoice);
  }, [selectedVoice]);

  useEffect(() => {
    localStorage.setItem('selected_lang', selectedLang);
  }, [selectedLang]);

  useEffect(() => {
    localStorage.setItem('tts_settings', JSON.stringify(settings));
  }, [settings]);

  useEffect(() => {
    localStorage.setItem('project_name', projectName);
  }, [projectName]);

  useEffect(() => {
    localStorage.setItem('scratchpad', scratchpad);
  }, [scratchpad]);

  useEffect(() => {
    localStorage.setItem('global_volume', globalVolume.toString());
  }, [globalVolume]);

  // Mark preview as stale when anything changes
  useEffect(() => {
    setIsPreviewStale(true);
    if (globalPreviewWaveSurfer.current?.isPlaying()) {
      globalPreviewWaveSurfer.current.pause();
    }
  }, [generations, projectName]);

  const handleRefreshPreview = async () => {
    const activeGenerations = generations.filter(g => g.enabled);
    if (activeGenerations.length === 0) {
      setPreviewUrl(null);
      return;
    }

    setIsConcatenating(true);
    try {
      // Use OfflineAudioContext for faster and more RAM-efficient rendering
      const sampleRate = 44100;
      const totalDuration = activeGenerations.reduce((acc, g) => acc + (g.endTime - g.startTime), 0);
      
      const offlineCtx = new OfflineAudioContext(
        2, 
        Math.max(1, Math.ceil(totalDuration * sampleRate)), 
        sampleRate
      );

      let currentTimeOffset = 0;

      // Decode and schedule buffers
      for (const gen of activeGenerations) {
        const resp = await fetch(gen.blobUrl);
        const arrayBuffer = await resp.arrayBuffer();
        const fullBuffer = await offlineCtx.decodeAudioData(arrayBuffer);
        
        const source = offlineCtx.createBufferSource();
        source.buffer = fullBuffer;
        source.connect(offlineCtx.destination);
        
        // Schedule play from startTime for (endTime - startTime) duration
        source.start(currentTimeOffset, gen.startTime, gen.endTime - gen.startTime);
        currentTimeOffset += (gen.endTime - gen.startTime);
      }

      const renderedBuffer = await offlineCtx.startRendering();
      const wavBlob = await bufferToWav(renderedBuffer);
      
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      const url = URL.createObjectURL(wavBlob);
      setPreviewUrl(url);
      setIsPreviewStale(false);
      
      // Auto play after refresh
      setTimeout(() => {
        if (globalPreviewWaveSurfer.current) {
          globalPreviewWaveSurfer.current.play();
        }
      }, 100);
    } catch (err) {
      console.error('Concatenation error:', err);
      alert('Failed to refresh preview. If you have many segments, try clearing some or exporting individually.');
    } finally {
      setIsConcatenating(false);
    }
  };

  // Initialize Global Preview WaveSurfer
  useEffect(() => {
    if (!globalPreviewContainerRef.current || !previewUrl) return;

    if (globalPreviewWaveSurfer.current) {
      globalPreviewWaveSurfer.current.destroy();
    }

    globalPreviewWaveSurfer.current = WaveSurfer.create({
      container: globalPreviewContainerRef.current,
      waveColor: '#4b5563',
      progressColor: '#818cf8',
      cursorColor: '#ffffff',
      cursorWidth: 1,
      barWidth: 2,
      barGap: 3,
      barRadius: 4,
      height: 40,
      normalize: true,
    });

    globalPreviewWaveSurfer.current.setVolume(globalVolume);

    globalPreviewWaveSurfer.current.on('play', () => setIsPreviewPlaying(true));
    globalPreviewWaveSurfer.current.on('pause', () => setIsPreviewPlaying(false));
    globalPreviewWaveSurfer.current.on('finish', () => setIsPreviewPlaying(false));
    globalPreviewWaveSurfer.current.on('ready', () => {
      globalPreviewWaveSurfer.current?.setVolume(globalVolume);
    });

    globalPreviewWaveSurfer.current.load(previewUrl);
    globalPreviewWaveSurfer.current.setVolume(globalVolume);

    return () => {
      globalPreviewWaveSurfer.current?.destroy();
    };
  }, [previewUrl]);

  useEffect(() => {
    globalPreviewWaveSurfer.current?.setVolume(globalVolume);
  }, [globalVolume]);

  // Fetch initial data
  useEffect(() => {
    async function fetchData() {
      setConnectionError(null);
      console.log('Attempting to fetch data from:', backendUrl);
      try {
        const [voicesRes, langRes] = await Promise.all([
          fetch(`${backendUrl}/speakers_list`).catch(e => { throw new Error(`Speakers list unreachable: ${e.message}`) }),
          fetch(`${backendUrl}/languages`).catch(e => { throw new Error(`Languages endpoint unreachable: ${e.message}`) })
        ]);

        const settingsRes = await fetch(`${backendUrl}/get_tts_settings`).catch(() => null);

        if (voicesRes.ok) {
          const voiceData = await voicesRes.json();
          console.log('Voices response:', voiceData);
          const rawVoices = Array.isArray(voiceData) 
            ? voiceData 
            : (voiceData.speakers || voiceData.voices || []);
          const normalizedVoices = [...rawVoices].sort((a, b) => a.localeCompare(b));
          setVoices(normalizedVoices);
          if (normalizedVoices.length > 0) setSelectedVoice(prev => prev || normalizedVoices[0]);
        }

        if (langRes.ok) {
          const langData = await langRes.json();
          console.log('Languages response:', langData);
          // Handle various possible return shapes: { "languages": ... } or { "language": ... } or raw object
          const normalizedLangs = langData.languages || langData.language || langData;
          setLanguages(normalizedLangs);
          const langCodes = Object.values(normalizedLangs).filter(v => typeof v === 'string') as string[];
          if (langCodes.length > 0) setSelectedLang(prev => prev || langCodes[0]);
        }

        if (settingsRes && settingsRes.ok) {
          const remoteSettings = await settingsRes.json();
          setSettings(remoteSettings);
        }
      } catch (err: any) {
        console.error('Fetch Error:', err);
        setConnectionError(err.message || 'Connection failed');
      }
    }
    fetchData();
  }, []);

  const handleGenerate = async () => {
    await performGeneration(inputText, selectedVoice, selectedLang);
  };

  const performGeneration = async (text: string, speaker: string, language: string, insertAfterId?: string) => {
    console.log('Generating TTS:', { text, speaker, language, insertAfterId });
    
    setIsGenerating(true);
    try {
      const payload = {
        text: text,
        speaker_wav: speaker,
        language: language
      };

      const response = await fetch(`${backendUrl}/tts_to_audio/`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Generation failed (${response.status}): ${errorText}`);
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      
      const audio = new Audio(url);
      return new Promise<void>((resolve) => {
        audio.onloadedmetadata = () => {
          const newGen: Generation = {
            id: uuidv4(),
            text: text,
            speaker: speaker,
            language: language,
            blobUrl: url,
            duration: audio.duration,
            startTime: 0,
            endTime: audio.duration,
            enabled: true,
            timestamp: Date.now()
          };

          setGenerations(prev => {
            if (insertAfterId) {
              const index = prev.findIndex(g => g.id === insertAfterId);
              const next = [...prev];
              next.splice(index + 1, 0, newGen);
              return next;
            }
            return [...prev, newGen];
          });
          setIsGenerating(false);
          resolve();
        };
        audio.onerror = () => {
          setIsGenerating(false);
          alert('Failed to load generated audio');
          resolve();
        };
      });
    } catch (err) {
      console.error('Generation error:', err);
      alert('Failed to generate audio. Ensure the backend at ' + backendUrl + ' is accessible.');
      setIsGenerating(false);
    }
  };

  const handleUpdateSettings = async (newSettings: TTSSettings) => {
    setSettings(newSettings);
    try {
      await fetch(`${backendUrl}/set_tts_settings`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newSettings)
      });
    } catch (err) {
      console.error('Error saving settings:', err);
    }
  };

  const handleToggleEnable = (id: string) => {
    setGenerations(prev => prev.map(g => g.id === id ? { ...g, enabled: !g.enabled } : g));
  };

  const handleDelete = (id: string) => {
    setGenerations(prev => {
      const target = prev.find(g => g.id === id);
      if (target) URL.revokeObjectURL(target.blobUrl);
      return prev.filter(g => g.id !== id);
    });
  };

  const handleUpdateTrim = (id: string, start: number, end: number) => {
    setGenerations(prev => prev.map(g => g.id === id ? { ...g, startTime: start, endTime: end } : g));
  };

  const handleDuplicate = (id: string) => {
    setGenerations(prev => {
      const target = prev.find(g => g.id === id);
      if (!target) return prev;
      
      const newGen: Generation = {
        ...target,
        id: uuidv4(),
        timestamp: Date.now()
      };
      
      // Insert after the target
      const index = prev.findIndex(g => g.id === id);
      const newGenerations = [...prev];
      newGenerations.splice(index + 1, 0, newGen);
      return newGenerations;
    });
  };

  const handleRegenerateDuplicate = (id: string) => {
    const target = generations.find(g => g.id === id);
    if (!target) return;
    performGeneration(target.text, target.speaker, target.language, id);
  };

  const handleExportAll = async () => {
    const activeGenerations = generations.filter(g => g.enabled);
    if (activeGenerations.length === 0) return;

    const zip = new JSZip();
    const folderName = projectName.replace(/[^a-z0-9]/gi, '_').toLowerCase();
    const folder = zip.folder(folderName);
    
    if (!folder) return;

    // Helper for timecode formatting (HH:MM:SS:FF at 24fps)
    const formatTimecode = (seconds: number) => {
      const h = Math.floor(seconds / 3600);
      const m = Math.floor((seconds % 3600) / 60);
      const s = Math.floor(seconds % 60);
      const f = Math.floor((seconds % 1) * 24);
      return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}:${f.toString().padStart(2, '0')}`;
    };

    let edlContent = `TITLE: ${projectName}\nFCM: NON-DROP FRAME\n\n`;
    let recordIn = 0;

    for (let i = 0; i < activeGenerations.length; i++) {
      const gen = activeGenerations[i];
      const fileName = `segment_${(i + 1).toString().padStart(3, '0')}.wav`;
      
      // Fetch the blob and add to zip
      const response = await fetch(gen.blobUrl);
      const blob = await response.blob();
      folder.file(fileName, blob);

      // Add to EDL
      const duration = gen.endTime - gen.startTime;
      const srcIn = formatTimecode(gen.startTime);
      const srcOut = formatTimecode(gen.endTime);
      const recIn = formatTimecode(recordIn);
      const recOut = formatTimecode(recordIn + duration);

      edlContent += `${(i + 1).toString().padStart(3, '0')}  AX       A     C        ${srcIn} ${srcOut} ${recIn} ${recOut}\n`;
      edlContent += `* FROM CLIP NAME: ${fileName}\n`;
      edlContent += `* SOURCE TEXT: ${gen.text.substring(0, 100)}${gen.text.length > 100 ? '...' : ''}\n\n`;

      recordIn += duration;
    }

    folder.file(`${folderName}.edl`, edlContent);

    const content = await zip.generateAsync({ type: 'blob' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(content);
    link.download = `${folderName}_archive.zip`;
    link.click();
  };

  const handleDownloadPreview = () => {
    if (!previewUrl) return;
    const link = document.createElement('a');
    link.href = previewUrl;
    link.download = `${projectName}.wav`;
    link.click();
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;

    if (over && active.id !== over.id) {
      setGenerations((items) => {
        const oldIndex = items.findIndex((i) => i.id === active.id);
        const newIndex = items.findIndex((i) => i.id === over.id);

        return arrayMove(items, oldIndex, newIndex);
      });
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      handleGenerate();
    }
  };

  return (
    <div className="w-full h-screen bg-base-950 text-[#E0E0E0] font-sans flex flex-col overflow-hidden select-none">
      {/* Header Navigation */}
      <header className="h-16 border-b border-base-750 flex items-center justify-between px-6 bg-base-900 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 bg-accent-600 rounded-sm flex items-center justify-center font-bold text-white">A</div>
          <h1 className="text-lg font-semibold tracking-tight uppercase">Audio Studio</h1>
        </div>
          <div className="flex items-center gap-6">
            {connectionError ? (
              <div className="hidden md:flex items-center gap-2 bg-red-900/20 px-3 py-1.5 rounded border border-red-500/30 text-red-400 text-[10px] font-bold">
                <XCircle size={14} />
                BACKEND UNREACHABLE
              </div>
            ) : (
              <div className="hidden md:flex items-center gap-2 bg-green-900/20 px-3 py-1.5 rounded border border-green-500/30 text-green-400 text-[10px] font-bold">
                <CheckCircle2 size={14} />
                SYSTEM LIVE
              </div>
            )}
            <div className="hidden md:flex items-center gap-3 bg-base-800 px-4 py-2 rounded border border-base-750">
            <span className="text-[10px] uppercase tracking-widest text-neutral-500 font-bold">Global Volume</span>
            <div className="w-32 h-1 bg-base-750 rounded-full relative group">
              <input 
                type="range" 
                min="0" max="1" step="0.01" 
                value={globalVolume}
                onChange={(e) => setGlobalVolume(parseFloat(e.target.value))}
                className="absolute inset-0 w-full h-full opacity-0 z-10 cursor-pointer"
              />
              <div 
                className="absolute left-0 top-0 h-full bg-accent-500 rounded-full transition-all"
                style={{ width: `${globalVolume * 100}%` }}
              ></div>
              <div 
                className="absolute top-1/2 -translate-y-1/2 w-3 h-3 bg-white rounded-full shadow-lg border border-neutral-200 transition-all"
                style={{ left: `calc(${globalVolume * 100}% - 6px)` }}
              ></div>
            </div>
            <span className="text-[10px] font-mono text-accent-500 font-bold">{Math.round(globalVolume * 100)}%</span>
          </div>
          <div className="text-xs text-neutral-500 font-mono whitespace-nowrap">v3.0.0 | {backendUrl.replace('http://', '').replace('https://', '')}</div>
        </div>
      </header>

      <div className="flex-1 flex overflow-hidden">
        {/* Sidebar: Controls & Settings */}
        <aside className="w-full md:w-[360px] border-r border-base-750 bg-base-900 flex flex-col p-6 gap-6 overflow-y-auto">
          <section>
            <label className="text-[11px] font-bold uppercase text-neutral-500 mb-3 block tracking-wider">Network Configuration</label>
            <div className="space-y-2">
              <span className="text-[10px] text-neutral-600 uppercase block font-bold">Backend URL</span>
              <div className="flex gap-2">
                <input 
                  type="text"
                  value={backendUrl}
                  onChange={(e) => setBackendUrl(e.target.value)}
                  className="flex-1 bg-base-800 border border-base-750 p-2 text-xs rounded outline-none focus:border-accent-500 text-white transition-colors"
                  placeholder="http://address:port"
                />
                <button 
                  onClick={() => window.location.reload()}
                  className="p-2 bg-base-800 border border-base-750 rounded text-neutral-500 hover:text-accent-500 transition-colors"
                  title="Reconnect"
                >
                  <RefreshCw size={14} />
                </button>
              </div>
            </div>
          </section>

          <section>
            <label className="text-[11px] font-bold uppercase text-neutral-500 mb-3 block tracking-wider">Voice Selection</label>
            <div className="space-y-4">
              <div>
                <span className="text-[10px] text-neutral-600 uppercase mb-1 block font-bold">Voice sample</span>
                <select 
                  value={selectedVoice}
                  onChange={(e) => setSelectedVoice(e.target.value)}
                  className="w-full bg-base-800 border border-base-750 p-3 text-sm rounded outline-none focus:border-accent-500 appearance-none text-white cursor-pointer transition-colors"
                >
                  {voices.length === 0 && <option>Loading voices...</option>}
                  {voices.map(v => <option key={v} value={v}>{v}</option>)}
                </select>
              </div>
              <div>
                <span className="text-[10px] text-neutral-600 uppercase mb-1 block font-bold">Language</span>
                <select 
                  value={selectedLang}
                  onChange={(e) => setSelectedLang(e.target.value)}
                  className="w-full bg-base-800 border border-base-750 p-3 text-sm rounded outline-none focus:border-accent-500 appearance-none text-white cursor-pointer transition-colors"
                >
                  {Object.keys(languages).length === 0 && <option>Loading...</option>}
                  {Object.entries(languages).map(([name, code]) => {
                    if (typeof code !== 'string') return null;
                    return (
                      <option key={code} value={code}>{code}</option>
                    );
                  })}
                </select>
              </div>
            </div>
          </section>

          <section>
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-bold uppercase text-neutral-500 tracking-wider">Engine Parameters</label>
              <button 
                onClick={() => handleUpdateSettings(DEFAULT_SETTINGS)}
                className="text-[9px] text-neutral-500 hover:text-accent-500 font-bold uppercase"
              >
                Reset
              </button>
            </div>
            
            <div className="grid grid-cols-2 gap-x-4 gap-y-4 pt-3">
              {Object.entries(settings).map(([key, value]) => {
                if (typeof value === 'boolean') return null;
                if (typeof value !== 'number') return null;
                return (
                  <div key={key} className="space-y-1.5">
                    <span className="text-[10px] text-neutral-600 uppercase font-bold block">{key.replace('_penalty', '').replace('_', ' ')}</span>
                    <input 
                      type="number"
                      step={key === 'top_k' ? 1 : 0.05}
                      value={value}
                      onChange={(e) => handleUpdateSettings({ ...settings, [key]: parseFloat(e.target.value) || 0 })}
                      className="w-full bg-base-800 border border-base-750 p-2 text-xs rounded outline-none focus:border-accent-500 text-white transition-colors"
                    />
                  </div>
                );
              })}
            </div>
          </section>

          <section className="flex-1 flex flex-col min-h-0">
            <label className="text-[11px] font-bold uppercase text-neutral-500 mb-3 block tracking-wider">Project</label>
            <input 
              type="text"
              value={projectName}
              onChange={(e) => setProjectName(e.target.value)}
              className="w-full bg-base-800 border border-base-750 p-3 text-sm rounded outline-none focus:border-accent-500 text-white transition-colors mb-4"
              placeholder="Session Title"
            />
            
            <label className="text-[11px] font-bold uppercase text-neutral-500 mb-3 block tracking-wider flex items-center gap-2">
              <FileText size={12} />
              Scratchpad
            </label>
            <textarea 
              value={scratchpad}
              onChange={(e) => setScratchpad(e.target.value)}
              className="flex-1 w-full bg-base-800 border border-base-750 p-3 text-xs rounded outline-none focus:border-accent-500 resize-none text-neutral-400 font-sans leading-relaxed transition-colors"
              placeholder="Reflections and notes..."
            />
          </section>
        </aside>
        <main className="flex-1 flex flex-col overflow-hidden relative">
          <section className="p-6 border-b border-base-750 bg-base-900 shrink-0">
            <label className="text-[11px] font-bold uppercase text-neutral-500 mb-3 block tracking-wider">Content</label>
            <div className="space-y-4">
              <textarea 
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={handleKeyDown}
                className="w-full h-[140px] bg-base-800 border border-base-750 p-4 text-sm rounded outline-none focus:border-accent-500 resize-none text-gray-300 font-sans leading-relaxed transition-colors shadow-inner"
                placeholder="Compose your script here..."
              />
              <button 
                onClick={handleGenerate}
                disabled={isGenerating || !inputText}
                className="w-full bg-accent-600 hover:bg-accent-700 disabled:opacity-50 disabled:hover:bg-accent-600 py-4 rounded font-bold uppercase tracking-[0.2em] text-sm transition-all border-b-4 border-accent-900 active:border-b-0 active:translate-y-1 flex items-center justify-center gap-3 group"
              >
                {isGenerating ? <Loader2 size={18} className="animate-spin" /> : <Mic size={18} className="group-hover:scale-110 transition-transform" />}
                Generate
              </button>
            </div>
          </section>

          <section className="flex-1 flex flex-col bg-base-950 overflow-hidden">
            <div className="p-4 border-b border-base-750 bg-base-900 flex justify-between items-center shrink-0">
              <label className="text-[11px] font-bold uppercase text-neutral-500 tracking-wider">Session Repertoire ({generations.length})</label>
              <div className="flex gap-4 text-[10px] font-mono font-bold">
                <span className="text-green-500">● ENGINE READY</span>
                <span className="text-neutral-600">AUD_BUFFER: STABLE</span>
              </div>
            </div>
            
            <div className="flex-1 p-6 space-y-4 overflow-y-auto">
              <DndContext 
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragEnd={handleDragEnd}
              >
                <SortableContext 
                  items={generations}
                  strategy={verticalListSortingStrategy}
                >
                  {generations.map((gen, index) => {
                    return (
                      <TTSItem 
                        key={gen.id} 
                        gen={gen} 
                        volume={globalVolume}
                        order={index + 1}
                        onToggle={() => handleToggleEnable(gen.id)}
                        onDelete={() => handleDelete(gen.id)}
                        onDuplicate={() => handleDuplicate(gen.id)}
                        onRegenerateDuplicate={() => handleRegenerateDuplicate(gen.id)}
                        onTrim={(start, end) => handleUpdateTrim(gen.id, start, end)}
                      />
                    );
                  })}
                </SortableContext>
              </DndContext>
              
              {generations.length === 0 && (
                <div className="h-full flex flex-col items-center justify-center text-neutral-700 opacity-50 border-2 border-dashed border-base-750 rounded-lg">
                  <Mic size={48} className="mb-4" />
                  <p className="text-sm uppercase tracking-[0.2em] font-bold">Empty Queue</p>
                </div>
              )}
            </div>
          </section>
        </main>
      </div>

      {/* Footer: Global Preview & Final Export */}
      <footer className="h-24 bg-base-900 border-t border-base-750 flex items-center justify-between px-6 shrink-0 z-20 gap-8">
        <div className="flex items-center gap-8 shrink-0">
          <div className="flex flex-col">
            <span className="text-[10px] uppercase tracking-widest text-neutral-600 font-bold">Duration</span>
            <span className="text-xl font-mono text-accent-500 font-bold leading-none">
              {generations
                .filter(g => g.enabled)
                .reduce((acc, g) => acc + (g.endTime - g.startTime), 0)
                .toFixed(1)}s
            </span>
          </div>
          <div className="hidden lg:flex flex-col">
            <span className="text-[10px] uppercase tracking-widest text-neutral-600 font-bold">Segments</span>
            <span className="text-lg font-mono text-neutral-400 font-bold leading-none">
              {generations.filter(g => g.enabled).length}/{generations.length}
            </span>
          </div>
        </div>

        <div className={cn(
          "flex-1 flex items-center gap-4 bg-base-800 border border-base-750 p-2 pl-4 rounded transition-all",
          isPreviewStale ? "border-accent-500/30" : "border-base-750"
        )}>
          <div className="flex items-center gap-3">
            <span className="text-[10px] font-bold text-neutral-500 uppercase tracking-widest rotate-180 [writing-mode:vertical-lr]">MASTER</span>
            {isPreviewStale ? (
              <button 
                onClick={handleRefreshPreview}
                disabled={isConcatenating || generations.length === 0}
                className="w-10 h-10 rounded-full bg-accent-600/10 text-accent-500 flex items-center justify-center hover:bg-accent-600/20 active:scale-95 transition-all border border-accent-500/20 shadow-lg"
                title="Refresh Preview"
              >
                {isConcatenating ? <Loader2 size={24} className="animate-spin" /> : <RefreshCw size={24} />}
              </button>
            ) : (
              <button 
                onClick={() => isPreviewPlaying ? globalPreviewWaveSurfer.current?.pause() : globalPreviewWaveSurfer.current?.play()}
                className="w-10 h-10 rounded-full bg-accent-600 text-white flex items-center justify-center hover:bg-accent-500 active:scale-95 transition-all shadow-lg"
              >
                {isPreviewPlaying ? <Pause size={24} fill="currentColor" /> : <Play size={24} fill="currentColor" className="ml-1" />}
              </button>
            )}
          </div>

          <div className="flex-1 h-10 relative">
            <div ref={globalPreviewContainerRef} className="w-full h-full" />
            {isPreviewStale && generations.length > 0 && (
              <div className="absolute inset-0 bg-base-950/60 backdrop-blur-[1px] flex items-center justify-center pointer-events-none">
                <span className="text-[9px] font-bold text-accent-500 uppercase tracking-widest opacity-80">Composition Updated</span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1 border-l border-base-750 pl-3">
            <button 
              onClick={handleDownloadPreview}
              disabled={!previewUrl || isPreviewStale}
              className="p-2.5 text-neutral-500 hover:text-accent-500 transition-colors"
              title="Download Master (.wav)"
            >
              <Download size={20} />
            </button>
          </div>
        </div>

        <div className="shrink-0">
          <button 
            onClick={handleExportAll}
            disabled={generations.length === 0}
            className="px-6 py-3 rounded bg-base-800 border border-base-750 text-[11px] font-bold uppercase tracking-widest hover:bg-base-750 text-neutral-400 hover:text-accent-500 transition-all active:scale-95"
          >
            Export Archive
          </button>
        </div>
      </footer>
    </div>
  );
}

interface TTSItemProps {
  key?: React.Key;
  gen: Generation;
  volume: number;
  order: number;
  onToggle: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onRegenerateDuplicate: () => void;
  onTrim: (start: number, end: number) => void;
}

function TTSItem({ 
  gen, 
  volume, 
  order,
  onToggle, 
  onDelete, 
  onDuplicate,
  onRegenerateDuplicate,
  onTrim,
}: TTSItemProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging
  } = useSortable({ id: gen.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 50 : 'auto',
    opacity: isDragging ? 0.3 : 1
  };

  const containerRef = useRef<HTMLDivElement>(null);
  const wavesurfer = useRef<WaveSurfer | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);

  useEffect(() => {
    if (!containerRef.current) return;

    wavesurfer.current = WaveSurfer.create({
      container: containerRef.current,
      waveColor: '#94a3b8',
      progressColor: '#e11d48',
      cursorColor: '#ffffff',
      cursorWidth: 1,
      barWidth: 2,
      barGap: 3,
      barRadius: 2,
      height: 56,
      normalize: true,
    });

    const regions = wavesurfer.current.registerPlugin(RegionsPlugin.create());

    wavesurfer.current.on('play', () => setIsPlaying(true));
    wavesurfer.current.on('pause', () => setIsPlaying(false));
    wavesurfer.current.on('finish', () => {
      setIsPlaying(false);
      wavesurfer.current?.setTime(gen.startTime);
    });

    wavesurfer.current.on('decode', () => {
      regions.clearRegions();
      regions.addRegion({
        start: gen.startTime,
        end: gen.endTime,
        color: 'rgba(99, 102, 241, 0.2)',
        drag: true,
        resize: true,
        id: 'trim-region'
      });
    });

    regions.on('region-updated', (region) => {
      if (region.id === 'trim-region') {
        onTrim(region.start, region.end);
      }
    });

    wavesurfer.current.load(gen.blobUrl);
    wavesurfer.current.setVolume(volume);

    return () => {
      wavesurfer.current?.destroy();
    };
  }, [gen.blobUrl]);

  useEffect(() => {
    wavesurfer.current?.setVolume(volume);
  }, [volume]);

  const handlePlayPause = () => {
    if (!wavesurfer.current) return;
    
    if (!isPlaying) {
      const currentTime = wavesurfer.current.getCurrentTime();
      if (currentTime < gen.startTime || currentTime > gen.endTime) {
        wavesurfer.current.setTime(gen.startTime);
      }
      wavesurfer.current.play();
    } else {
      wavesurfer.current.pause();
    }
  };

  const handleDownload = () => {
    const link = document.createElement('a');
    link.href = gen.blobUrl;
    link.download = `voiceover_${gen.speaker}_${new Date().toISOString()}.wav`;
    link.click();
  };

  return (
    <motion.div 
      layout
      ref={setNodeRef}
      style={style}
      initial={{ opacity: 0, x: -20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 20 }}
      className={cn(
        "bg-base-900 border border-base-750 p-4 rounded flex items-center gap-5 transition-all group",
        !gen.enabled && "opacity-40 grayscale",
        isDragging && "border-accent-500 shadow-2xl bg-base-800"
      )}
    >
      <div 
        {...attributes} 
        {...listeners} 
        className="cursor-grab active:cursor-grabbing p-1 -ml-1 text-neutral-500 hover:text-accent-500 transition-colors"
      >
        <GripVertical size={20} />
      </div>

      <div className="flex flex-col items-center gap-1 shrink-0">
        <button 
          onClick={handlePlayPause}
          className="w-10 h-10 bg-base-800 text-accent-500 rounded-full flex items-center justify-center cursor-pointer hover:bg-base-750 transition-all shadow-lg active:scale-90 border border-base-750"
        >
          {isPlaying ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" className="ml-1" />}
        </button>
        <span className="text-[9px] font-mono text-neutral-500 font-black">{order.toString().padStart(2, '0')}</span>
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex justify-between items-center mb-2">
          <span className="text-sm font-semibold text-neutral-400 truncate max-w-[200px] md:max-w-md">"{gen.text}"</span>
          <div className="flex items-center gap-4 shrink-0 px-2">
            <span className="text-[10px] font-mono text-accent-500 font-bold">
              {Math.floor(gen.endTime / 60).toString().padStart(2, '0')}:
              {(gen.endTime % 60).toFixed(1).padStart(4, '0')}
            </span>
            <input 
              type="checkbox" 
              checked={gen.enabled} 
              onChange={onToggle}
              className="w-4 h-4 rounded-sm border-base-750 bg-base-800 text-accent-600 focus:ring-accent-500 cursor-pointer"
            />
          </div>
        </div>

        <div className="h-14 bg-base-950 border border-base-800 relative rounded">
          <div ref={containerRef} className="w-full h-full" />
        </div>
        
        <div className="flex items-center gap-3 mt-2">
          <div className="flex gap-2">
            <span className="text-[9px] font-bold text-neutral-500 bg-base-800 px-2 py-0.5 rounded uppercase tracking-widest border border-base-750">{gen.speaker}</span>
            <span className="text-[9px] font-bold text-neutral-500 bg-base-800 px-2 py-0.5 rounded uppercase tracking-widest border border-base-750">{gen.language}</span>
          </div>
          <div className="h-3 w-px bg-base-750" />
          <div className="flex items-center gap-1.5 text-neutral-500">
            <Scissors size={10} className="text-accent-500/40" />
            <span className="text-[9px] font-mono font-bold">{(gen.endTime - gen.startTime).toFixed(2)}s</span>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-1 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
        <button 
          onClick={handleDownload}
          className="p-2 hover:bg-base-750 rounded text-neutral-500 hover:text-accent-500 transition-colors"
          title="Download"
        >
          <Download size={16} />
        </button>
        <button 
          onClick={onDuplicate}
          className="p-2 hover:bg-base-750 rounded text-neutral-500 hover:text-accent-500 transition-colors"
          title="Duplicate"
        >
          <Copy size={16} />
        </button>
        <button 
          onClick={onRegenerateDuplicate}
          className="p-2 hover:bg-base-750 rounded text-neutral-500 hover:text-accent-500 transition-colors"
          title="Duplicate & Regenerate"
        >
          <RefreshCw size={14} />
        </button>
        <button 
          onClick={onDelete}
          className="p-2 hover:bg-base-750 rounded text-neutral-500 hover:text-red-400 transition-colors"
          title="Delete"
        >
          <Trash2 size={16} />
        </button>
      </div>
    </motion.div>
  );
}

// Audio Buffer to WAV Converter Utility
async function bufferToWav(buffer: AudioBuffer): Promise<Blob> {
  const numOfChan = buffer.numberOfChannels;
  const length = buffer.length * numOfChan * 2 + 44;
  const buffer_arr = new ArrayBuffer(length);
  const view = new DataView(buffer_arr);
  const channels = [];
  let sample;
  let offset = 0;
  let pos = 0;

  function setUint16(data: number) {
    view.setUint16(pos, data, true);
    pos += 2;
  }

  function setUint32(data: number) {
    view.setUint32(pos, data, true);
    pos += 4;
  }

  // write WAVE header
  setUint32(0x46464952);                         // "RIFF"
  setUint32(length - 8);                         // file length - 8
  setUint32(0x45564157);                         // "WAVE"

  setUint32(0x20746d66);                         // "fmt " chunk
  setUint32(16);                                 // length = 16
  setUint16(1);                                  // PCM (uncompressed)
  setUint16(numOfChan);
  setUint32(buffer.sampleRate);
  setUint32(buffer.sampleRate * 2 * numOfChan);  // avg. bytes/sec
  setUint16(numOfChan * 2);                      // block-align
  setUint16(16);                                 // 16-bit

  setUint32(0x61746164);                         // "data" - chunk
  setUint32(length - pos - 4);                   // chunk length

  for(let i = 0; i < buffer.numberOfChannels; i++)
    channels.push(buffer.getChannelData(i));

  while(pos < length) {
    for(let i = 0; i < numOfChan; i++) {
      sample = Math.max(-1, Math.min(1, channels[i][offset]));
      sample = (0.5 + sample < 0 ? sample * 32768 : sample * 32767) | 0;
      view.setInt16(pos, sample, true);
      pos += 2;
    }
    offset++;
  }

  return new Blob([buffer_arr], {type: 'audio/wav'});
}
