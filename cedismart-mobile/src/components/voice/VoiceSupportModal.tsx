import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  Modal,
  Pressable,
  ScrollView,
  Platform,
  Alert,
  AppState,
  Linking,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Mic,
  MicOff,
  PhoneOff,
  ChevronDown,
  MoreHorizontal,
  Volume2,
  Volume1,
  Square,
} from 'lucide-react-native';
import { useThemeStore } from '../../stores/themeStore';
import { useAccessibilityPreferences } from '../../providers/AccessibilityPreferences';
import {
  AssistantButton,
  AssistantPicker,
  CallTimer,
  centered,
  circle,
  palette,
} from '../shared/AssistantKit';
import { useMiniCall } from './FloatingCallBar';
import { VoicePersona, VOICE_PERSONAS, CALL_INTRODUCTIONS } from '../../services/assistant';
export { VOICE_PERSONAS };
export type { VoicePersona };
import * as Haptics from 'expo-haptics';
import { useQueryClient, useQuery } from '@tanstack/react-query';
import {
  useAudioStream,
  AudioStreamBuffer,
  requestRecordingPermissionsAsync,
  getRecordingPermissionsAsync,
  setAudioModeAsync,
} from 'expo-audio';
import { VoiceState } from './VoiceOrb';
import { voiceService, VoicePlaybackFeedback } from '../../services/voiceService';
import {
  recognitionError,
  isGreeting,
  isPlaybackControl,
  VOICE_RECOGNITION_TIMEOUT_MS,
  VOICE_SYNTHESIS_TIMEOUT_MS,
} from '../../services/voiceSession';
import { isInterruption, privateText } from '../../services/liveSupport';
import { VoiceCapture } from '../../services/voiceCapture';
import { useAuthStore } from '../../stores/authStore';
import apiClient, { profileGet, profilePost } from '../../api/client';
import { formatGHS } from '../../utils/currency';
import { voiceText, voiceProposal, supportHistory, resolveProposal } from '../../services/supportUi';
import type { Message } from '../shared/SupportModal';
import uuid from 'react-native-uuid';
import { tryVoiceSave, VoiceSavePayload } from '../../services/voiceTransaction';
import { getPrecachedBridge } from '../../assets/audio/precachedBridges';

// Helper to filter out silence artifacts, background noise, or model timestamp hallucinations (e.g. "00:00")
const isInvalidTranscript = (text: string) => {
  if (!text) return true;
  const cleaned = text.trim();
  if (cleaned === 'Voice note received') return true;
  if (/^\[?\(?\d{1,2}:\d{2}(\.\d+)?\)?\]?$/.test(cleaned)) return true;
  if (/^<[^>]+>$/.test(cleaned) || /^\([^)]+\)$/.test(cleaned) || /^\[[^\]]+\]$/.test(cleaned)) return true;
  if (/^[\s.,!?;:-]+$/.test(cleaned)) return true;
  return false;
};

// Generated once with the same three CediSmart voices used for dynamic answers.
const greetings: Record<VoicePersona, number> = {
  akosua: require('../../assets/audio/akosua.mp3'),
  kwame: require('../../assets/audio/kwame.mp3'),
  esi: require('../../assets/audio/esi.mp3'),
};

// Pre-generated with the same three neural voices; zero extra synthesis calls per call.
const introductions: Record<VoicePersona, number> = {
  akosua: require('../../assets/audio/akosua-intro.mp3'),
  kwame: require('../../assets/audio/kwame-intro.mp3'),
  esi: require('../../assets/audio/esi-intro.mp3'),
};

export interface VoiceSupportModalProps {
  visible: boolean;
  onClose: (call?: NonNullable<Message['call']>) => void;
  messages: Message[];
  voicePersona: VoicePersona;
  onPersona: (persona: VoicePersona, save?: boolean) => void;
  language: 'en' | 'twi' | 'pidgin';
  autoPilot: boolean;
  hideAmounts?: boolean;
  onPrivacy?: () => void;
  quiet?: boolean;
  onQuiet?: (quiet: boolean) => void;
  deepAudit: boolean;
  supportType: 'general' | 'auth';
  onAddMessage: (msg: Message) => void;
  onUpdateMessage: (msg: Message) => void;
  userName?: string;
  phone?: string;
  initialContext?: string;
}

export const VoiceSupportModal: React.FC<VoiceSupportModalProps> = ({
  visible,
  onClose,
  messages,
  voicePersona,
  onPersona,
  language,
  autoPilot,
  deepAudit,
  supportType,
  hideAmounts = false,
  onPrivacy,
  quiet = false,
  onQuiet,
  onAddMessage,
  onUpdateMessage,
  userName,
  phone,
  initialContext = 'dashboard',
}) => {
  const user = useAuthStore((state) => state.user);
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();

  const colors = palette(useThemeStore((state) => state.theme) === 'dark');
  const { reduceMotion } = useAccessibilityPreferences();
  const [picker, setPicker] = useState(false);
  const [minimized, minimize] = useState(false);
  const [since, setSince] = useState(0);
  const [speaker, setSpeaker] = useState(true);
  const [lastWords, setLastWords] = useState('');
  const [speakingReply, setSpeakingReply] = useState(false);
  const [showOptions, options] = useState(false);
  const turnIds = useRef<string[]>([]);
  const introduced = useRef(false);
  const { height, width } = useWindowDimensions();
  const captions = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const { stream } = useAudioStream({
    sampleRate: 16000,
    channels: 1,
    encoding: 'float32',
    onBuffer: (buffer) => handleMicrophoneBuffer(buffer),
  });

  // Voice Interaction States
  const [voiceState, setVoiceState] = useState<VoiceState>('idle');
  const [liveCaptions, setLiveCaptions] = useState(false);
  const [allowInterruption, setAllowInterruption] = useState(true);
  const [monitoring, setMonitoring] = useState(false);
  const [partial, setPartial] = useState('');
  const [captionFailed, setCaptionFailed] = useState(false);
  const captionRef = useRef<AbortController | null>(null);
  const captionAt = useRef(0);
  // A turn begun during playback always requires review before a transaction can be saved.
  const overlapRef = useRef<{ playing: string | null } | null>(null);
  const heardRef = useRef(false);
  const monitorRef = useRef<{ reply: string; clip: VoiceCapture; preparing: boolean } | null>(null);
  const silent = quiet || hideAmounts;
  const bridgeFinish = useRef<(() => void) | null>(null);
  const personaRef = useRef(voicePersona);
  personaRef.current = voicePersona;
  const interruptible = useRef(allowInterruption);
  interruptible.current = allowInterruption;
  const silentRef = useRef(silent);
  silentRef.current = silent;
  const display = (text: string) => privateText(text, hideAmounts);
  const [isMuted, setIsMuted] = useState(false);
  const [audioLevel, setAudioLevel] = useState(0);
  const [heardSpeech, setHeardSpeech] = useState(false);
  const [listeningHint, setListeningHint] = useState('');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [dynamicStatus, setDynamicStatus] = useState<string | null>(null);
  const [actionToast, setActionToast] = useState<{
    title: string;
    description: string;
  } | null>(null);
  // Playback-driven captions and session guards; no synthetic typewriter timer.
  const [streamingAiText, setStreamingAiText] = useState('');
  const captureRef = useRef(new VoiceCapture());
  const captureActiveRef = useRef(false);
  const lastBufferAtRef = useRef(0);
  const lastVisualLevelAt = useRef(0);
  const microphoneRestartsRef = useRef(0);
  const isProcessingRef = useRef(false);
  const activeRef = useRef(false);
  const turnRef = useRef(0);
  const requestRef = useRef<AbortController | null>(null);
  const microphoneStartingRef = useRef<Promise<void> | null>(null);
  const microphonePermissionRef = useRef(false);
  const mutedRef = useRef(isMuted);
  const messagesRef = useRef(messages);
  const voiceStateRef = useRef(voiceState);
  const retryAudioRef = useRef<string | null>(null);
  const saveNeedsReview = useRef(false);
  const microphoneStopRef = useRef<Promise<void> | null>(null);
  const isRequestingPermissionRef = useRef(false);
  mutedRef.current = isMuted;
  messagesRef.current = messages;
  voiceStateRef.current = voiceState;

  const isCurrentTurn = (turn: number) => activeRef.current && turnRef.current === turn;
  const foregroundRef = useRef(AppState.currentState === 'active');
  const canListen = () =>
    activeRef.current && foregroundRef.current && !mutedRef.current && !isProcessingRef.current && !retryAudioRef.current;

  // Fetch accounts & categories for intelligent ledger actions
  const { data: accounts } = useQuery<any[]>({
    queryKey: ['accounts', user?.id],
    queryFn: async () => {
      const res = await profileGet(user?.id, '/accounts/');
      return res.data;
    },
    enabled: visible && !!user && supportType !== 'auth',
  });

  const { data: categories } = useQuery<any[]>({
    queryKey: ['categories', user?.id],
    queryFn: async () => {
      const res = await profileGet(user?.id, '/categories/');
      return res.data;
    },
    enabled: visible && !!user && supportType !== 'auth',
  });

  const cancelCaption = () => {
    captionRef.current?.abort();
    captionRef.current = null;
    captionAt.current = 0;
  };

  const stopMonitor = () => {
    if (!monitorRef.current) return;
    monitorRef.current = null;
    cancelCaption();
    setMonitoring(false);
    try {
      stream.stop();
    } catch {}
  };

  const stopMicrophone = () => {
    stopMonitor();
    cancelCaption();
    setPartial('');
    captureActiveRef.current = false;
    if (microphoneStopRef.current) return microphoneStopRef.current;
    const stopping = (async () => {
      try {
        await microphoneStartingRef.current;
        try {
          stream.stop();
        } catch {
          /* Native stream already released on unmount. */
        }
        // Keep the selected output route when the microphone stops.
        await setAudioModeAsync({
          allowsRecording: voiceService.earpiece,
          playsInSilentMode: true,
          shouldRouteThroughEarpiece: voiceService.earpiece,
          interruptionMode: 'doNotMix',
        });
      } catch {}
      setAudioLevel(0);
    })();
    microphoneStopRef.current = stopping;
    void stopping.finally(() => {
      if (microphoneStopRef.current === stopping) microphoneStopRef.current = null;
    });
    return stopping;
  };

  const cleanupVoiceSession = async () => {
    activeRef.current = false;
    voiceService.earpiece = false;
    ++turnRef.current;
    requestRef.current?.abort();
    requestRef.current = null;
    isProcessingRef.current = false;
    setDynamicStatus(null);
    captureRef.current = new VoiceCapture();
    retryAudioRef.current = null;
    void voiceService.stop();
    await stopMicrophone();
  };

  const startListeningLoop = async () => {
    if (!canListen()) return;
    await microphoneStopRef.current;
    if (!canListen() || microphoneStartingRef.current || stream.isStreaming) return;
    const turn = turnRef.current;
    const start = async () => {
      try {
        let granted = microphonePermissionRef.current;
        if (!granted) {
          const check = await getRecordingPermissionsAsync();
          if (check.granted) {
            granted = true;
            microphonePermissionRef.current = true;
            setPermissionDenied(false);
          } else {
            isRequestingPermissionRef.current = true;
            try {
              const permission = await requestRecordingPermissionsAsync();
              granted = permission.granted;
              microphonePermissionRef.current = permission.granted;
              setPermissionDenied(!permission.granted);
            } finally {
              isRequestingPermissionRef.current = false;
            }
          }
        }
        if (!granted) {
          setVoiceError('Microphone access is off. Enable it in settings.');
          setVoiceState('idle');
          return;
        }
        if (!isCurrentTurn(turn) || !canListen()) return;
        await setAudioModeAsync({
          playsInSilentMode: true,
          allowsRecording: true,
          shouldRouteThroughEarpiece: voiceService.earpiece,
          interruptionMode: 'doNotMix',
        });
        if (!isCurrentTurn(turn) || !canListen()) return;
        captureRef.current = new VoiceCapture();
        overlapRef.current = null;
        setHeardSpeech(false);
        heardRef.current = false;
        setPartial('');
        setCaptionFailed(false);
        captureActiveRef.current = true;
        lastBufferAtRef.current = Date.now();
        await stream.start();
        if (!isCurrentTurn(turn) || !canListen()) {
          captureActiveRef.current = false;
          stream.stop();
          return;
        }
        setVoiceError(null);
        setSince((prev) => prev || Date.now());
        setVoiceState('listening');
      } catch (error: any) {
        if (!isCurrentTurn(turn)) return;
        captureActiveRef.current = false;
        console.warn('[VoiceSupport] Microphone start failed', { code: error.code });
        setVoiceState('idle');
        setVoiceError('The microphone could not start. Please retry.');
      }
    };
    const pending = start();
    microphoneStartingRef.current = pending;
    try {
      await pending;
    } finally {
      if (microphoneStartingRef.current === pending) microphoneStartingRef.current = null;
    }
  };

  // Start with the chosen assistant's local introduction, then open the microphone.
  // A persona change or foreground resume never replays the introduction.
  useEffect(() => {
    if (!visible) return;
    activeRef.current = true;
    foregroundRef.current = AppState.currentState === 'active';
    saveNeedsReview.current = messagesRef.current.some(m => m.voiceRecovery && !m.savedCards?.includes(m.id));
    setListeningHint('');
    microphonePermissionRef.current = false;
    setPermissionDenied(false);
    mutedRef.current = false;
    isProcessingRef.current = false;
    setIsMuted(false);
    microphoneRestartsRef.current = 0;
    setVoiceError(null);
    setActionToast(null);
    retryAudioRef.current = null;
    setStreamingAiText('');
    setSpeakingReply(false);
    setVoiceState('idle');
    if (!introduced.current && foregroundRef.current) {
      introduced.current = true;
      setSince(prev => prev || Date.now());
      isProcessingRef.current = true;
      const persona = personaRef.current;
      const turn = ++turnRef.current;
      void playResponse(CALL_INTRODUCTIONS[persona], introductions[persona], turn);
    } else {
      void startListeningLoop();
    }
    return () => {
      void cleanupVoiceSession();
    };
  }, [visible]);

  // Do not leave a microphone or a delayed response running when the app is backgrounded.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      foregroundRef.current = state === 'active';
      if (isRequestingPermissionRef.current) return;
      if (state !== 'active' && activeRef.current) {
        microphonePermissionRef.current = false;
        retryAudioRef.current = null; // Do not resume stale captured audio after leaving the app.
        captureRef.current = new VoiceCapture();
        setVoiceError(null);
        setDynamicStatus(null);
        setStreamingAiText('');
        setSpeakingReply(false);
        setAudioLevel(0);
        ++turnRef.current;
        requestRef.current?.abort();
        isProcessingRef.current = false;
        void voiceService.stop();
        void stopMicrophone();
        setVoiceState('idle');
      } else if (state === 'active' && activeRef.current && !mutedRef.current) {
        // Returned to foreground while unmuted: resume listening
        void startListeningLoop();
      }
    });
    return () => subscription.remove();
  }, []);

  // Keep a single read-only caption request in flight. Interim text is never a command.
  const requestCaption = async (clip: VoiceCapture, time: number, playback: boolean) => {
    if (captionRef.current || time < captionAt.current || (!playback && !liveCaptions)) return;
    const controller = new AbortController();
    captionRef.current = controller;
    captionAt.current = time + (playback ? 1000 : 1600);
    try {
      const response = await apiClient.post(
        '/support/voice/captions',
        {
          audio_base64: clip.toWavBase64(playback ? 1.8 : 7),
        },
        { signal: controller.signal, timeout: 6000 },
      );
      if (controller.signal.aborted || !activeRef.current) return;
      const text = String(response.data?.transcript || '').trim();
      if (!text || isInvalidTranscript(text)) return;
      if (playback) {
        const monitor = monitorRef.current;
        if (monitor?.clip === clip && isInterruption(text, monitor.reply)) {
          // "Stop" simply yields the floor. Keep the beginning of a new question,
          // but never use a provisional caption itself as a financial command.
          void interruptResponse(isPlaybackControl(text) ? undefined : monitor);
        }
      } else if (captureRef.current === clip && canListen()) {
        setPartial(text);
        setCaptionFailed(false);
      }
    } catch {
      if (!controller.signal.aborted) {
        if (playback) stopMonitor();
        else setCaptionFailed(true);
      }
    } finally {
      if (captionRef.current === controller) captionRef.current = null;
    }
  };

  const startMonitor = async (reply: string, turn: number, preparing = false) => {
    if (
      !interruptible.current ||
      !microphonePermissionRef.current ||
      mutedRef.current ||
      !isCurrentTurn(turn) ||
      !foregroundRef.current
    )
      return;
    if (monitorRef.current) {
      monitorRef.current.preparing = preparing;
      monitorRef.current.reply = reply;
      return;
    }
    const monitor = { reply, clip: new VoiceCapture(), preparing };
    monitorRef.current = monitor;
    try {
      await stream.start();
      if (monitorRef.current === monitor) setMonitoring(true);
      else if (!captureActiveRef.current && !monitorRef.current) stream.stop();
    } catch {
      if (monitorRef.current === monitor) stopMonitor();
    }
  };

  // Process real PCM samples directly: React renders cannot consume microphone levels.
  const handleMicrophoneBuffer = (buffer: AudioStreamBuffer) => {
    const monitor = monitorRef.current;
    if (monitor) {
      // Verify speech against the playing reply before handing the mic to a new turn.
      if (mutedRef.current || !activeRef.current || !foregroundRef.current) return;
      try {
        const state = monitor.clip.append(buffer);
        if (monitor.preparing && state.hasSpeech) {
          // No speaker echo while waiting for synthesis. Hand over without a network round trip.
          void interruptResponse(monitor);
        } else if (!monitor.preparing) {
          if (!captionRef.current) monitor.clip.keepRecent(2);
          if (state.durationMillis >= 400 && state.hasSpeech && !state.shouldSend) {
            void requestCaption(monitor.clip, state.durationMillis, true);
          }
        }
      } catch {
        stopMonitor();
      }
      return;
    }
    if (!captureActiveRef.current || !canListen()) return;
    lastBufferAtRef.current = Date.now();
    microphoneRestartsRef.current = 0;
    try {
      const detection = captureRef.current.append(buffer);
      if (Date.now() - lastVisualLevelAt.current >= 80) {
        lastVisualLevelAt.current = Date.now();
        setAudioLevel(detection.level);
      }
      if (detection.hasSpeech && !heardRef.current) {
        heardRef.current = true;
        Haptics.selectionAsync().catch(() => {});
      }
      if (
        detection.hasSpeech &&
        detection.lastSpeechAt - detection.firstSpeechAt >= 420 &&
        detection.durationMillis - detection.lastSpeechAt < 180 &&
        !detection.shouldSend
      ) {
        void requestCaption(captureRef.current, detection.durationMillis, false);
      }
      setHeardSpeech(detection.hasSpeech);
      if (detection.hasSpeech) setListeningHint('');
      if (detection.noSignal) {
        // Some Android noise gates return digital silence until the next word.
        // Keep the stream open so speech can still wake the detector.
        setListeningHint('No microphone sound · check mic access');
        captureRef.current = new VoiceCapture();
        cancelCaption();
      } else if (detection.shouldSend) {
        console.info('[VoiceSupport] Automatic speech submission', {
          durationMs: Math.round(detection.durationMillis),
          sampleRate: buffer.sampleRate,
        });
        void stopAndProcessAudio();
      } else if (detection.timedOut) {
        // Stay hands-free through silence. Bound memory without turning off listening.
        captureRef.current = new VoiceCapture();
        cancelCaption();
      }
    } catch {
      void stopMicrophone();
      setVoiceState('idle');
      setVoiceError('The microphone audio could not be read. Please retry.');
    }
  };

  useEffect(() => {
    if (!visible) return;
    const watchdog = setInterval(() => {
      if (
        !captureActiveRef.current ||
        !canListen() ||
        microphoneStartingRef.current ||
        Date.now() - lastBufferAtRef.current < 8000
      )
        return;
      captureActiveRef.current = false;
      console.warn('[VoiceSupport] Microphone idle or stopped delivering audio');
      void stopMicrophone().then(() => {
        if (!canListen()) return;
        if (microphoneRestartsRef.current++ < 2) {
          void startListeningLoop();
        } else {
          setVoiceState('idle');
          setVoiceError('The microphone stopped responding. Please retry.');
        }
      });
    }, 2000);
    return () => clearInterval(watchdog);
  }, [visible]);

  const synthesizeReply = async (reply: string, signal: AbortSignal): Promise<string | null> => {
    if (silentRef.current) return null;
    const startedAt = Date.now();
    try {
      const response = await apiClient.post(
        '/support/voice/synthesize',
        {
          text: voiceText(reply).slice(0, 1000),
          voice_name: 'Kore',
          voice_persona: personaRef.current,
        },
        { timeout: VOICE_SYNTHESIS_TIMEOUT_MS, signal },
      );
      if (!response.data?.audio_base64) throw new Error('missing_audio');
      return response.data.audio_base64;
    } catch (error: any) {
      if (!signal.aborted)
        console.warn('[VoiceSupport] Synthesis failed', {
          status: error.response?.status,
          code: error.code,
          elapsedMs: Date.now() - startedAt,
        });
      return null;
    }
  };

  const playBridgePhrase = (text: string, audioB64: string, turn: number): Promise<void> => {
    return new Promise<void>((resolve) => {
      if (!isCurrentTurn(turn) || silentRef.current) {
        resolve();
        return;
      }
      const signal = requestRef.current?.signal;
      const finish = () => {
        bridgeFinish.current = null;
        signal?.removeEventListener('abort', finish);
        if (isCurrentTurn(turn) && !signal?.aborted) {
          setAudioLevel(0);
          setVoiceState('thinking');
          setDynamicStatus('Preparing voice…');
        }
        resolve();
      };
      bridgeFinish.current = finish;
      signal?.addEventListener('abort', finish, { once: true });
      setVoiceState('speaking');
      setDynamicStatus('Speaking…');
      setStreamingAiText(text);
      void voiceService.speakNeural(
        audioB64,
        () => {
          if (isCurrentTurn(turn)) {
            setVoiceState('speaking');
            setDynamicStatus('Speaking…');
          }
        },
        finish,
        finish,
        { onAudioLevel: level => { if (isCurrentTurn(turn)) setAudioLevel(level); } },
      );
    });
  };

  const playResponse = async (reply: string, neuralAudio: string | number | null, turn: number) => {
    if (!isCurrentTurn(turn)) return;
    setSpeakingReply(true);
    const feedback: VoicePlaybackFeedback = {
      onAudioLevel: (level) => {
        if (isCurrentTurn(turn)) setAudioLevel(level);
      },
    };
    const started = () => {
      if (isCurrentTurn(turn)) {
        setVoiceState('speaking');
        setDynamicStatus('Speaking…');
        void startMonitor(reply, turn);
      }
    };
    const done = () => {
      if (!isCurrentTurn(turn)) return;
      stopMonitor();
      setStreamingAiText(reply);
      setSpeakingReply(false);
      isProcessingRef.current = false;
      setDynamicStatus(null);
      setAudioLevel(0);
      setVoiceState('idle');
      void startListeningLoop();
    };
    const failed = () => {
      if (!isCurrentTurn(turn)) return;
      setListeningHint('Audio unavailable · turn on captions to read the reply');
      done();
    };
    setStreamingAiText(reply);
    if (silentRef.current) {
      done();
      return;
    }
    if (neuralAudio !== null) void voiceService.speakNeural(neuralAudio, started, done, failed, feedback);
    else failed();
  };

  /**
   * Stop recording and send audio to backend for transcription and action execution
   */
  const stopAndProcessAudio = async (retryAudio?: string) => {
    if (!activeRef.current || !foregroundRef.current || mutedRef.current || isProcessingRef.current) return;
    isProcessingRef.current = true;
    const turn = ++turnRef.current;
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setVoiceError(null);
    setStreamingAiText('');
    setSpeakingReply(false);
    setActionToast(null);
    const requestStartedAt = Date.now();

    setVoiceState('thinking');
    setDynamicStatus('Thinking…');
    setAudioLevel(0);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});

    try {
      await stopMicrophone();
      if (!isCurrentTurn(turn)) return;
      const overlap = overlapRef.current;
      const base64Audio = retryAudio || captureRef.current.turnAudio();
      captureRef.current = new VoiceCapture();
      if (!isCurrentTurn(turn)) return;
      retryAudioRef.current = base64Audio;

      // Send to backend /support/voice endpoint
      const cleanName = (userName || '')
        .replace(/^(mr|mrs|ms|dr|rev|prof)\.?\s+/i, '')
        .trim()
        .split(' ')[0];
      const res = await apiClient.post(
        '/support/voice',
        {
          audio_base64: base64Audio,
          audio_mime_type: 'audio/wav',
          user_name: cleanName || userName,
          phone: phone || 'Anonymous',
          initial_context: initialContext,
          // Return text and action immediately. Never synthesize a bridge we already have.
          synthesize_audio: false,
          messages: supportHistory(messagesRef.current),
          language,
          voice_persona: personaRef.current,
          auto_pilot: overlap === null && !retryAudio && !saveNeedsReview.current && !!user && supportType !== 'auth' && autoPilot,
          deep_audit: deepAudit,
        },
        { signal: controller.signal, timeout: VOICE_RECOGNITION_TIMEOUT_MS },
      );
      if (!isCurrentTurn(turn)) return;

      const recognitionFailure = recognitionError(res.data);
      if (recognitionFailure) {
        isProcessingRef.current = false;
        setDynamicStatus(null);
        setVoiceState('idle');
        setVoiceError(recognitionFailure);
        return;
      }
      // Clear the retry buffer before executing any action.
      retryAudioRef.current = null;
      const transcript = res.data?.transcript || '';
      let reply = res.data?.response || "I'm listening, go ahead.";
      let neuralAudio: string | number | null = null;
      let bridgeDone: Promise<void> | undefined;
      const action = res.data?.action;

      // Filter out empty background noise or timestamp hallucinations (e.g. "00:00")
      const hasValidSpeech = !isInvalidTranscript(transcript);

      if (
        overlap &&
        ((overlap.playing && !isInterruption(transcript, overlap.playing)) || isPlaybackControl(transcript))
      ) {
        isProcessingRef.current = false;
        setDynamicStatus(null);
        setVoiceState('idle');
        void startListeningLoop();
        return;
      }
      if (!hasValidSpeech) {
        // Do not mistake an empty transcript for a successful conversation.
        isProcessingRef.current = false;
        setDynamicStatus(null);
        setVoiceState('idle');
        setListeningHint('I didn’t catch that. Please say it again.');
        void startListeningLoop();
        return;
      }

      // Append user transcription directly to shared conversation thread
      if (hasValidSpeech) {
        const userMsg: Message = {
          id: 'msg-' + Date.now(),
          role: 'user',
          content: transcript,
          status: 'sent',
          actions: [],
        };
        setLastWords(transcript);
        turnIds.current.push(userMsg.id);
        onAddMessage(userMsg);
      }

      // Keep proposed actions in chat for review unless Auto-Pilot is explicitly on.
      let card = '';
      let recoveryMessage: Message | undefined;
      if (language === 'en' && isGreeting(transcript) && (!action?.type || action.type === 'general_reply')) {
        reply = 'Hi! How can I help you today?';
        neuralAudio = greetings[personaRef.current];
      } else if (supportType === 'auth' && action?.type && action.type !== 'general_reply') {
        reply = 'Sign in before checking or changing your financial records.';
      } else if (action?.type === 'create_transaction' && saveNeedsReview.current) {
        reply = 'An earlier save in this conversation needs review. Check your transactions or retry that existing card first. Nothing new was submitted.';
      } else if (action?.type === 'create_transaction' && (overlap !== null || !!retryAudio || !autoPilot || !user)) {
        const proposal = voiceProposal(action.payload);
        if (proposal) {
          card = `\n[PROPOSED_TRANSACTION: ${JSON.stringify(proposal)}]`;
          reply = `Review the ${formatGHS(proposal.amount)} ${proposal.transaction_type} in chat before saving.`;
        } else {
          reply = 'Please include the amount, wallet and category. Nothing was saved.';
        }
      } else if (action?.type === 'create_transaction' && action.payload) {
        setDynamicStatus('Recording expense…');
        const bridge = getPrecachedBridge('expense', personaRef.current, language);
        if (bridge) bridgeDone = playBridgePhrase(bridge.text, bridge.base64, turn);
        const actionPromise = handleExecuteVoiceTransaction(action.payload, turn);
        const result = await actionPromise;
        reply = result.reply;
        recoveryMessage = result.message;
      } else if (action && action.type === 'check_balance') {
        setDynamicStatus('Checking your balances…');
        const bridge = getPrecachedBridge('balance', personaRef.current, language);
        if (bridge) bridgeDone = playBridgePhrase(bridge.text, bridge.base64, turn);
        const fetchPromise = (async () => {
          setActionToast(null);
          try {
            const latestAccounts = await queryClient.fetchQuery<any[]>({
              queryKey: ['accounts', user?.id],
              queryFn: async () => {
                const accountResponse = await profileGet(user?.id, '/accounts/');
                return accountResponse.data;
              },
              staleTime: 0,
              retry: false,
            });
            if (!Array.isArray(latestAccounts)) throw new Error('Invalid accounts response');
            const activeAccounts = latestAccounts.filter((account) => account.is_active !== false);
            const totalBalance = activeAccounts.reduce((sum, account) => {
              const rawBalance = account.balance;
              const balance = Number(rawBalance);
              if (
                (typeof rawBalance !== 'number' && typeof rawBalance !== 'string') ||
                (typeof rawBalance === 'string' && !rawBalance.trim()) ||
                !Number.isFinite(balance)
              )
                throw new Error('Invalid account balance');
              return sum + balance;
            }, 0);
            if (!Number.isFinite(totalBalance)) throw new Error('Invalid total balance');

            const walletCount = activeAccounts.length;
            const walletLabel = walletCount === 1 ? 'wallet' : 'wallets';
            const formattedBalance = formatGHS(totalBalance);
            // Spell out the currency so speech engines don't read the cedi symbol as cents.
            const spokenAmount = formattedBalance.replace(/[₵\s]/g, '').replace(/^-/, 'minus ');
            return walletCount === 0
              ? "You don't have any active wallets set up yet."
              : `Your total tracked balance is ${spokenAmount} Ghana cedis across ${walletCount} active ${walletLabel}.`;
          } catch {
            return "I couldn't retrieve your balance right now. Please check your connection and try again.";
          }
        })();
        reply = await fetchPromise;
      } else if (action && action.type === 'check_budget') {
        setDynamicStatus('Checking your budgets…');
        const bridge = getPrecachedBridge('budget', personaRef.current, language);
        if (bridge) bridgeDone = playBridgePhrase(bridge.text, bridge.base64, turn);
        const budgetPromise = (async () => {
          setActionToast(null);
          try {
            const latestBudgets = await queryClient.fetchQuery<any[]>({
              queryKey: ['budgets', user?.id],
              queryFn: async () => {
                const res = await profileGet(user?.id, '/budgets/');
                return res.data;
              },
              staleTime: 0,
              retry: false,
            });
            if (!Array.isArray(latestBudgets) || latestBudgets.length === 0) {
              return "You don't have any budgets set for this month yet. You can set one up in the Budgets tab.";
            }
            // Field names match BudgetResponse in cedismart-api/app/modules/budgets/schemas.py.
            const totals = latestBudgets.reduce(
              (acc, curr) => {
                const budgeted = Number(curr.budgeted_amount);
                const spent = Number(curr.spent_amount);
                if (!Number.isFinite(budgeted) || !Number.isFinite(spent))
                  throw new Error('Invalid budget amounts');
                return { budgeted: acc.budgeted + budgeted, spent: acc.spent + spent };
              },
              { budgeted: 0, spent: 0 },
            );
            const pct = totals.budgeted > 0 ? Math.round((totals.spent / totals.budgeted) * 100) : 0;
            const toSpoken = (value: number) => formatGHS(value).replace(/[₵\s]/g, '');
            const spentSpoken = toSpoken(totals.spent);
            const budgetedSpoken = toSpoken(totals.budgeted);
            if (totals.spent > totals.budgeted) {
              return `You have spent ${spentSpoken} Ghana cedis against a ${budgetedSpoken} cedi budget this month. That is ${toSpoken(totals.spent - totals.budgeted)} cedis over.`;
            } else {
              return `You have spent ${spentSpoken} Ghana cedis of your ${budgetedSpoken} cedi budget this month, about ${pct} percent. ${toSpoken(totals.budgeted - totals.spent)} cedis remain.`;
            }
          } catch {
            return "I couldn't retrieve your budget right now. Please check your connection and try again.";
          }
        })();
        reply = await budgetPromise;
      } else if (action && action.type === 'check_reports') {
        setDynamicStatus('Checking your financial report…');
        const bridge = getPrecachedBridge('report', personaRef.current, language);
        if (bridge) bridgeDone = playBridgePhrase(bridge.text, bridge.base64, turn);
        const reportPromise = (async () => {
          setActionToast(null);
          try {
            const now = new Date();
            const res = await profileGet(user?.id, '/reports/monthly', {
              params: { year: now.getFullYear(), month: now.getMonth() + 1 },
            });
            const data = res.data;
            if (!data) return "You don't have any recorded transactions for this month's report yet.";
            const inc = Number(data.total_income || 0);
            const exp = Number(data.total_expense || 0);
            const topCat = data.top_expense_category?.name;
            const topCatAmt = data.top_expense_category?.amount
              ? Number(data.top_expense_category.amount)
              : 0;
            const topCatStr = topCat
              ? `, with ${topCat} being your top expense at ${topCatAmt.toFixed(0)} Cedis`
              : '';
            return `This month, your total income is ${inc.toFixed(0)} Ghana Cedis and total spending is ${exp.toFixed(0)} Cedis${topCatStr}.`;
          } catch {
            return "I couldn't pull up your report right now. Please check your connection and try again.";
          }
        })();
        reply = await reportPromise;
      }

      if (!isCurrentTurn(turn)) return;
      // Append AI response to shared conversation thread
      const aiMsg: Message = {
        id: 'ai-' + Date.now(),
        role: 'model',
        content: reply + card,
        status: 'sent',
        actions: [],
      };
      if (!recoveryMessage) {
        turnIds.current.push(aiMsg.id);
        onAddMessage(aiMsg);
      }
      // Render the answer immediately. Prepare its audio while the local bridge plays.
      setStreamingAiText(reply);
      const preparedFor = personaRef.current;
      if (neuralAudio === null && !silentRef.current) {
        if (!bridgeDone) {
          setDynamicStatus('Preparing voice…');
          void startMonitor(reply, turn, true);
        }
        neuralAudio = await synthesizeReply(reply, controller.signal);
      }
      if (bridgeDone) await bridgeDone;
      if (!isCurrentTurn(turn)) return;
      // A switch during a request can change the voice, never replay the action.
      if (preparedFor !== personaRef.current && !silentRef.current) {
        neuralAudio = await synthesizeReply(reply, controller.signal);
      }
      await playResponse(reply, neuralAudio, turn);
    } catch (error: any) {
      if (!isCurrentTurn(turn) || controller.signal.aborted) return;
      console.warn('[VoiceSupport] Recognition failed', {
        status: error.response?.status,
        code: error.code,
        elapsedMs: Date.now() - requestStartedAt,
      });
      isProcessingRef.current = false;
      setDynamicStatus(null);
      setVoiceState('idle');
      setVoiceError(
        retryAudioRef.current
          ? 'Connection interrupted. Your recording is ready to retry.'
          : 'The voice request could not finish. Please retry.',
      );
    }
  };

  const handleExecuteVoiceTransaction = async (payload: any, turn: number): Promise<{ reply: string; message?: Message }> => {
    const noSave = (reply: string) => ({ reply });
    if (!user || !isCurrentTurn(turn)) return noSave('');
    let recovery: Message | undefined;
    try {
      const proposal = voiceProposal(payload);
      if (!proposal) return noSave('Please include the amount and category. Nothing was saved.');
      const wallets = accounts || (await profileGet(user.id, '/accounts/')).data;
      const categoriesForProfile = categories || (await profileGet(user.id, '/categories/')).data;
      if (!isCurrentTurn(turn)) return noSave('');
      const match = resolveProposal(proposal, wallets, categoriesForProfile);
      if (!match || !proposal.wallet_name) {
        return noSave('I need a specific wallet and category. Nothing was saved. Please use the transaction form.');
      }
      const txDateStr = new Date().toISOString().split('T')[0];
      const txType = proposal.transaction_type;
      const txDesc = (proposal.description || proposal.category_name || 'Voice expense').trim();
      const txPayload: VoiceSavePayload = {
        account_id: match.account_id, category_id: match.category_id, amount: proposal.amount,
        transaction_type: txType, description: txDesc, transaction_date: txDateStr,
        client_id: uuid.v4().toString(), notes: JSON.stringify({ source: 'voice_assistant' }),
      };
      const exactProposal = { ...proposal, description: txDesc, transaction_date: txDateStr,
        wallet_name: wallets.find((w: {id: string; name: string}) => w.id === match.account_id)?.name || proposal.wallet_name,
        category_name: categoriesForProfile.find((c: {id: string; name: string}) => c.id === match.category_id)?.name || proposal.category_name };
      if (!isCurrentTurn(turn)) return noSave('');
      // Record the exact reference in the chat before the network write, so ending
      // the call or losing connection never turns a retry into a new transaction.
      saveNeedsReview.current = true;
      const unconfirmed = 'Save not confirmed. Check your transactions, or retry this same reference in chat.';
      recovery = { id: 'ai-voice-save-' + txPayload.client_id, role: 'model', content:
        unconfirmed + `\n[PROPOSED_TRANSACTION: ${JSON.stringify(exactProposal)}]`,
        transactionIds: [txPayload.client_id], voiceRecovery: txPayload, status: 'sent', actions: [] };
      turnIds.current.push(recovery.id);
      onAddMessage(recovery);
      const owner = user.id;
      const current = () => isCurrentTurn(turn) && foregroundRef.current && useAuthStore.getState().user?.id === owner;
      const outcome = await tryVoiceSave(txPayload,
        data => profilePost(owner, '/transactions/', data),
        async clientId => (await profileGet(owner, '/transactions/', { params: { client_id: clientId, per_page: 1 } })).data?.data,
        current);
      // Invalidate even after an uncertain response: the server might have recorded it.
      for (const key of ['transactions', 'accounts', 'budgets', 'reports', 'support-insights', 'dashboard']) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
      if (outcome !== 'saved') {
        if (current()) setActionToast({ title: 'Save not confirmed', description: 'Review or retry the same reference in chat.' });
        return { reply: unconfirmed, message: recovery };
      }
      const formatted = formatGHS(proposal.amount);
      const reply = `Recorded ${formatted.replace(/[₵\s]/g, '')} Ghana cedis as ${txType} for ${txDesc}.`;
      if (current()) {
        saveNeedsReview.current = false;
        setActionToast({ title: `Recorded ${formatted} ${txType === 'income' ? 'Received' : 'Spent'}`, description: txDesc });
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
      // Updating the existing card (not appending a second turn) also lets a
      // just-ended call settle if the conversation is still mounted.
      if (useAuthStore.getState().user?.id === owner) onUpdateMessage({ ...recovery, content: reply, voiceRecovery: undefined, transactionIds: undefined });
      return { reply, message: recovery };
    } catch {
      if (recovery) return { reply: 'Save not confirmed. Check your transactions or retry the existing card.', message: recovery };
      return noSave('I could not prepare this transaction. Nothing was submitted.');
    }
  };

  const interruptResponse = (continuation?: NonNullable<typeof monitorRef.current>) => {
    if (continuation) {
      // Keep the same native stream. Stopping and restarting here used to cut
      // the first words off the next question.
      monitorRef.current = null;
      cancelCaption();
      setMonitoring(false);
    } else stopMonitor();
    const turn = ++turnRef.current;
    requestRef.current?.abort();
    requestRef.current = null;
    isProcessingRef.current = false;
    setDynamicStatus(null);
    setStreamingAiText('');
    setSpeakingReply(false);
    retryAudioRef.current = null;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy).catch(() => {});
    void voiceService.stop();
    setAudioLevel(0);
    if (continuation && isCurrentTurn(turn) && canListen()) {
      captureRef.current = continuation.clip;
      overlapRef.current = { playing: continuation.preparing ? null : continuation.reply };
      captureActiveRef.current = true;
      heardRef.current = true;
      setHeardSpeech(true);
      lastBufferAtRef.current = Date.now();
      setListeningHint('');
      setVoiceState('listening');
    } else {
      setVoiceState('idle');
      if (canListen()) void startListeningLoop();
    }
  };

  const handleToggleMute = () => {
    const next = !mutedRef.current;
    mutedRef.current = next;
    setIsMuted(next);
    if (next) {
      setHeardSpeech(false);
      void stopMicrophone();
      if (voiceStateRef.current === 'listening') setVoiceState('idle');
    } else {
      if (!voiceError) void startListeningLoop();
    }
  };

  const endCall = () => {
    if (!activeRef.current) return;
    const ids = turnIds.current;
    void cleanupVoiceSession();
    onClose(
      since
        ? { since, seconds: Math.floor((Date.now() - since) / 1000), persona: voicePersona, ids }
        : undefined,
    );
  };
  const select = (id: VoicePersona, save?: boolean) => {
    if (id !== voicePersona) {
      personaRef.current = id;
      if (speakingReply) interruptResponse();
      if (bridgeFinish.current) {
        void voiceService.stop();
        bridgeFinish.current();
      }
    }
    onPersona(id, save);
  };
  useEffect(() => {
    if (!silent) return;
    if (bridgeFinish.current) {
      void voiceService.stop();
      bridgeFinish.current();
    }
    if (speakingReply) interruptResponse();
  }, [silent]);
  useEffect(() => {
    if (!allowInterruption) stopMonitor();
  }, [allowInterruption]);
  const actions = useRef({ endCall, handleToggleMute });
  actions.current = { endCall, handleToggleMute };
  useEffect(() => {
    if (!visible || !minimized) return;
    const call = {
      persona: voicePersona,
      since,
      muted: isMuted,
      restore: () => minimize(false),
      end: () => actions.current.endCall(),
      toggle: () => actions.current.handleToggleMute(),
    };
    useMiniCall.setState({ call });
    return () => {
      if (useMiniCall.getState().call === call) useMiniCall.setState({ call: null });
    };
  }, [visible, minimized, isMuted, since, voicePersona]);
  const route = async () => {
    try {
      await setAudioModeAsync({
        shouldRouteThroughEarpiece: speaker,
        allowsRecording: speaker || !!monitorRef.current || captureActiveRef.current,
      });
      if (!activeRef.current) return;
      voiceService.earpiece = speaker;
      setSpeaker(!speaker);
    } catch {
      Alert.alert('Audio output unavailable', 'Use the audio output controls on your phone.');
    }
  };
  const room = height - insets.top - insets.bottom;
  const small = room < 650;
  const portrait = Math.min(width * 0.77, room * 0.34, 280);
  const start = Math.max(52, Math.round(room * (liveCaptions || voiceError?.length ? 0.11 : 0.19)));
  const status = voiceError
    ? 'Paused'
    : voiceState === 'speaking'
      ? 'Speaking'
      : voiceState === 'thinking'
        ? dynamicStatus || 'Thinking…'
        : isMuted
          ? 'Muted'
          : heardSpeech
            ? 'I’m listening…'
            : since
              ? 'Listening'
              : 'Connecting…';
  const control = (
    Icon: typeof Mic,
    label: string,
    onPress: () => void,
    selected: boolean,
    fill?: string,
  ) => (
    <Pressable
      onPress={onPress}
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={{ alignItems: 'center', gap: 7, width: '30%' }}
    >
      <View style={circle(small ? 48 : 58, fill || (selected ? colors.accent : colors.surface))}>
        <Icon size={24} color={fill ? 'white' : selected ? colors.background : colors.text} />
      </View>
      <Text style={{ color: colors.text, fontWeight: '500', fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
  const openSettings = () => {
    if (isMuted) {
      setIsMuted(false);
      mutedRef.current = false;
    }
    if (permissionDenied) void Linking.openSettings();
    else if (retryAudioRef.current) void stopAndProcessAudio(retryAudioRef.current);
    else void startListeningLoop();
  };
  return (
    <Modal
      visible={visible && !minimized}
      animationType={Platform.OS === 'ios' ? 'none' : 'fade'}
      onRequestClose={() =>
        picker ? setPicker(false) : showOptions ? options(false) : since ? minimize(true) : endCall()
      }
    >
      <View
        style={{
          flex: 1,
          backgroundColor: colors.background,
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            paddingHorizontal: 20,
            height: 52,
          }}
        >
          <Pressable
            accessibilityLabel="Minimize call"
            accessibilityRole="button"
            disabled={!since}
            onPress={() => minimize(true)}
            style={{ ...circle(44, colors.surface), opacity: since ? 1 : 0.3 }}
          >
            <ChevronDown color={colors.text} />
          </Pressable>
          <Text style={{ color: colors.text, fontSize: 16, fontWeight: '600' }}>
            {autoPilot && supportType !== 'auth' ? 'Auto-Pilot on' : 'CediSmart AI'}
          </Text>
          <Pressable
            accessibilityLabel="Call options"
            accessibilityRole="button"
            onPress={() => options(true)}
            style={circle(44, colors.surface)}
          >
            <MoreHorizontal color={colors.text} />
          </Pressable>
        </View>
        <ScrollView
          contentContainerStyle={{
            flexGrow: 1,
            alignItems: 'center',
            paddingTop: start - 52,
            paddingHorizontal: 20,
            paddingBottom: 10,
          }}
          showsVerticalScrollIndicator={false}
        >
          <View
            style={{
              ...circle(portrait * 0.84, colors.userBubble),
              position: 'absolute',
              top: start - 52 + portrait * 0.06,
              opacity: 0.62,
            }}
          />
          <AssistantButton
            colors={colors}
            persona={voicePersona}
            motion={minimized ? 'still' : isMuted ? 'muted' : voiceError ? 'muted' : voiceState}
            level={audioLevel}
            size={portrait}
            onOpen={() => setPicker(true)}
            onSelect={select}
            call
            choosing={picker}
          />
          <View
            style={{ ...centered, flexDirection: 'row', gap: 8, marginVertical: 6, opacity: picker ? 0 : 1 }}
          >
            <View style={circle(8, voiceError ? '#e09627' : isMuted ? colors.muted : colors.accent)} />
            <Text accessibilityLiveRegion="polite" style={{ color: colors.muted, fontSize: 16 }}>
              {status}
            </Text>
            {!!since && <CallTimer since={since} color={colors.muted} />}
          </View>
          {reduceMotion && <Text style={{ color: colors.muted, fontSize: 12, textAlign: 'center' }}>Reduced motion is enabled on this device.</Text>}
          {voiceError ? (
            <Pressable accessibilityRole="button" style={{ ...centered, padding: 12 }} onPress={openSettings}>
              <Text style={{ color: colors.text, textAlign: 'center' }}>{voiceError}</Text>
              <Text style={{ color: colors.accent, fontWeight: '700', marginTop: 8 }}>
                {permissionDenied ? 'Open settings' : 'Retry'}
              </Text>
            </Pressable>
          ) : (
            <>
              {!!listeningHint && (
                <Text style={{ color: colors.muted, textAlign: 'center' }}>{listeningHint}</Text>
              )}
              {speakingReply && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => interruptResponse()}
                  style={{ ...centered, flexDirection: 'row', gap: 6, minHeight: 44 }}
                >
                  <Square color={colors.accent} size={15} />
                  <Text style={{ color: colors.accent }}>
                    {monitoring ? 'Speak to interrupt or tap to stop' : 'Stop reply'}
                  </Text>
                </Pressable>
              )}
            </>
          )}
          {liveCaptions && (
            <ScrollView
              ref={captions}
              nestedScrollEnabled
              style={{
                marginTop: 12,
                maxHeight: Math.max(90, room * 0.18),
                width: '100%',
                borderRadius: 18,
                backgroundColor: colors.surface,
              }}
              contentContainerStyle={{ padding: 14, gap: 6 }}
              onContentSizeChange={() => captions.current?.scrollToEnd({ animated: true })}
            >
              {!!(partial || lastWords) && (
                <Text style={{ color: colors.muted, fontSize: 16 }}>
                  You · {display(partial || lastWords)}
                </Text>
              )}
              {!!streamingAiText && !partial && (
                <Text style={{ color: colors.text, fontSize: 17, lineHeight: 24 }}>
                  {display(streamingAiText)}
                </Text>
              )}
              {((!streamingAiText && !partial && !lastWords) || captionFailed) && (
                <Text style={{ color: colors.muted }}>
                  {captionFailed
                    ? 'Live preview unavailable. Final words will appear here.'
                    : 'Captions will appear here'}
                </Text>
              )}
            </ScrollView>
          )}
          {silent && (
            <Text style={{ color: colors.muted, marginTop: 12, textAlign: 'center' }}>
              {hideAmounts ? 'Private mode' : 'Quiet mode'} · Audio replies off
              {!liveCaptions ? ' · Turn on captions to read replies' : ''}
            </Text>
          )}
          {!!actionToast && (
            <Text style={{ color: colors.accent, marginTop: 12, textAlign: 'center' }}>
              {display(actionToast.title + ' · ' + actionToast.description)}
            </Text>
          )}
        </ScrollView>
        <View style={{ paddingHorizontal: 8, paddingTop: 8, paddingBottom: small ? 12 : 26 }}>
          <Pressable
            accessibilityLabel="Captions"
            accessibilityRole="switch"
            aria-checked={liveCaptions}
            onPress={() => {
              setLiveCaptions(!liveCaptions);
              setPartial('');
              if (liveCaptions && !monitorRef.current) cancelCaption();
            }}
            style={{
              ...centered,
              alignSelf: 'center',
              flexDirection: 'row',
              gap: 8,
              minHeight: 44,
              paddingHorizontal: 16,
              marginBottom: small ? 12 : 18,
              borderRadius: 24,
              backgroundColor: liveCaptions ? colors.accent : colors.surface,
            }}
          >
            <Text
              style={{
                fontSize: 12,
                fontWeight: '800',
                color: liveCaptions ? colors.background : colors.text,
                borderColor: liveCaptions ? colors.background : colors.text,
                borderWidth: 1.5,
                borderRadius: 4,
                paddingHorizontal: 3,
              }}
            >
              CC
            </Text>
            <Text
              style={{
                fontSize: 14,
                fontWeight: '600',
                color: liveCaptions ? colors.background : colors.text,
              }}
            >
              Captions
            </Text>
          </Pressable>
          <View style={{ flexDirection: 'row', justifyContent: 'space-evenly' }}>
            {control(isMuted ? MicOff : Mic, isMuted ? 'Unmute' : 'Mute', handleToggleMute, isMuted)}
            {control(PhoneOff, 'End', endCall, false, '#d63242')}
            {control(speaker ? Volume2 : Volume1, 'Speaker', route, speaker)}
          </View>
        </View>
        {picker && (
          <AssistantPicker
            colors={colors}
            persona={voicePersona}
            top={insets.top + Math.min(start + portrait * 0.9, room - 154)}
            onSelect={select}
            onDismiss={() => setPicker(false)}
          />
        )}
        {showOptions && (
          <View accessibilityViewIsModal style={{ position: 'absolute', inset: 0 }}>
            <Pressable
              accessibilityLabel="Close options"
              style={{ flex: 1, backgroundColor: '#00000030' }}
              onPress={() => options(false)}
            />
            <View
              style={{
                position: 'absolute',
                top: insets.top + 54,
                right: 18,
                backgroundColor: colors.surface,
                borderRadius: 20,
                padding: 10,
              }}
            >
              {(
                [
                  ['Hide amounts', hideAmounts, onPrivacy],
                  ['Quiet mode', quiet, () => onQuiet?.(!quiet)],
                  ['Voice interruption', allowInterruption, () => setAllowInterruption(!allowInterruption)],
                ] as const
              ).map(([key, enabled, toggle]) => (
                <Pressable
                  key={key}
                  accessibilityRole="switch"
                  accessibilityState={{ checked: enabled }}
                  onPress={() => {
                    toggle?.();
                    options(false);
                  }}
                  style={{ padding: 14 }}
                >
                  <Text style={{ color: colors.text, fontSize: 16 }}>
                    {key} · {enabled ? 'On' : 'Off'}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}
      </View>
    </Modal>
  );
};
