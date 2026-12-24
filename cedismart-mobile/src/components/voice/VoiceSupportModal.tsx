import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  Modal,
  TextInput,
  TextInputInstance,
  TouchableOpacity,
  TouchableWithoutFeedback,
  StyleSheet,
  ScrollView,
  ScrollViewInstance,
  Platform,
  KeyboardAvoidingView,
  Alert,
  AppState,
  Switch,
  ActivityIndicator,
  Linking,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { FadeInDown } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import { BlurView } from 'expo-blur';
import { useQueryClient, useQuery } from '@tanstack/react-query';
import {
  Mic,
  MicOff,
  X,
  Plus,
  ArrowUp,
  Camera,
  ImageIcon,
  Paperclip,
  MessageSquare,
  RefreshCw,
  ChevronRight,
  ChevronLeft,
  Volume2,
  Square,
} from 'lucide-react-native';
import {
  useAudioStream,
  AudioStreamBuffer,
  requestRecordingPermissionsAsync,
  getRecordingPermissionsAsync,
  setAudioModeAsync,
} from 'expo-audio';
import * as FileSystem from 'expo-file-system/legacy';
import { VoiceOrb, VoiceState } from './VoiceOrb';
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
import { SupportHeader } from '../shared/SupportHeader';
import { LinearGradient } from 'expo-linear-gradient';
import { useAuthStore } from '../../stores/authStore';
import apiClient, { profileGet, profilePost } from '../../api/client';
import { formatGHS } from '../../utils/currency';
import { voiceText, voiceProposal, supportHistory, resolveProposal } from '../../services/supportUi';
import type { Message } from '../shared/SupportModal';
import uuid from 'react-native-uuid';
import {
  getPrecachedBridge,
} from '../../assets/audio/precachedBridges';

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

export type VoicePersona = 'akosua' | 'kwame' | 'esi';

export const VOICE_PERSONAS: Record<
  VoicePersona,
  { name: string; label: string; gender: 'female' | 'male'; desc: string }
> = {
  akosua: { name: 'Akosua', label: '👩 Akosua', gender: 'female', desc: 'Warm Female' },
  kwame: { name: 'Kwame', label: '👨 Kwame', gender: 'male', desc: 'Confident Male' },
  esi: { name: 'Esi', label: '👩 Esi', gender: 'female', desc: 'Energetic Female' },
};

// Generated once with the same three CediSmart voices used for dynamic answers.
const greetings: Record<VoicePersona, number> = {
  akosua: require('../../assets/audio/akosua.mp3'),
  kwame: require('../../assets/audio/kwame.mp3'),
  esi: require('../../assets/audio/esi.mp3'),
};

export interface VoiceSupportModalProps {
  visible: boolean;
  onClose: () => void;
  messages: Message[];
  voicePersona: VoicePersona;
  onPersona: (persona: VoicePersona) => void;
  language: 'en' | 'twi' | 'pidgin';
  autoPilot: boolean;
  hideAmounts?: boolean;
  onPrivacy?: () => void;
  quiet?: boolean;
  onQuiet?: (quiet: boolean) => void;
  deepAudit: boolean;
  supportType: 'general' | 'auth';
  onAddMessage: (msg: Message) => void;
  userName?: string;
  phone?: string;
  initialContext?: string;
  navigation?: any;
}

export const VoiceSupportModal: React.FC<VoiceSupportModalProps> = ({
  visible,
  onClose,
  messages,
  voicePersona, onPersona, language, autoPilot, deepAudit, supportType,
  hideAmounts = false, onPrivacy, quiet = false, onQuiet,
  onAddMessage,
  userName,
  phone,
  initialContext = 'dashboard',
  navigation,
}) => {
  const user = useAuthStore((state) => state.user);
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const scrollViewRef = useRef<ScrollViewInstance>(null);
  const voiceInputRef = useRef<TextInputInstance>(null);

  const { stream } = useAudioStream({
    sampleRate: 16000,
    channels: 1,
    encoding: 'float32',
    onBuffer: (buffer) => handleMicrophoneBuffer(buffer),
  });

  // Voice Interaction States
  const [voiceState, setVoiceState] = useState<VoiceState>('idle');
  const [interruptedTrigger, setInterruptedTrigger] = useState(0);
  const [isCompactView, setIsCompactView] = useState(false);
  const [liveCaptions, setLiveCaptions] = useState(true);
  const [allowInterruption, setAllowInterruption] = useState(true);
  const [monitoring, setMonitoring] = useState(false);
  const [partial, setPartial] = useState('');
  const [captionFailed, setCaptionFailed] = useState(false);
  const [preview, setPreview] = useState<VoicePersona | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const previewRef = useRef<AbortController | null>(null);
  const captionRef = useRef<AbortController | null>(null);
  const captionAt = useRef(0);
  // A turn begun during playback always requires review before a transaction can be saved.
  const overlapRef = useRef<{ playing: string | null } | null>(null);
  const heardRef = useRef(false);
  const monitorRef = useRef<{ reply: string; clip: VoiceCapture; preparing: boolean } | null>(null);
  const silent = quiet || hideAmounts;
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
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [showVoiceSubmenu, setShowVoiceSubmenu] = useState(false);
  const [attachedImage, setAttachedImage] = useState<{
    uri: string;
    base64: string;
    mimeType: string;
    name?: string;
  } | null>(null);

  // In-Voice Typing States (allows typing inside voice mode without closing)
  const [isTypingInVoice, setIsTypingInVoice] = useState(false);
  const [voiceInputText, setVoiceInputText] = useState('');
  const [availableHeight, setAvailableHeight] = useState(0);
  const [pendingText, setPendingText] = useState('');
  const shortComposer = isTypingInVoice && availableHeight > 0 && availableHeight < 300;

  const controlInk = '#e2fff2';

  // Attachment Handlers for ChatGPT-style '+' Menu inside Voice Mode
  const handleLaunchCamera = async () => {
    enterTyping();
    setShowAttachMenu(false);
    Haptics.selectionAsync().catch(() => {});
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('Permission Required', 'Please allow camera access in your device settings.');
        return;
      }
      const res = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 0.65,
        base64: true,
      });
      if (activeRef.current && !res.canceled && res.assets[0]?.base64) {
        setAttachedImage({
          uri: res.assets[0].uri,
          base64: res.assets[0].base64,
          mimeType: res.assets[0].mimeType || 'image/jpeg',
          name: 'Camera Photo',
        });
        setIsTypingInVoice(true);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
    } catch (e) {
      console.warn('[VoiceSupport] Camera error:', e);
    }
  };

  const handlePickPhotos = async () => {
    enterTyping();
    setShowAttachMenu(false);
    Haptics.selectionAsync().catch(() => {});
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('Permission Required', 'Please allow photo library access in your device settings.');
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 0.65,
        base64: true,
      });
      if (activeRef.current && !res.canceled && res.assets[0]?.base64) {
        setAttachedImage({
          uri: res.assets[0].uri,
          base64: res.assets[0].base64,
          mimeType: res.assets[0].mimeType || 'image/jpeg',
          name: res.assets[0].fileName || 'Photo',
        });
        setIsTypingInVoice(true);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
    } catch (e) {
      console.warn('[VoiceSupport] Photo picker error:', e);
    }
  };

  const handlePickDocument = async () => {
    enterTyping();
    setShowAttachMenu(false);
    Haptics.selectionAsync().catch(() => {});
    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: ['image/*', 'application/pdf', 'text/plain'],
        copyToCacheDirectory: true,
      });
      if (activeRef.current && !res.canceled && res.assets && res.assets[0]) {
        const file = res.assets[0];
        const b64 = await FileSystem.readAsStringAsync(file.uri, {
          encoding: FileSystem.EncodingType.Base64,
        });
        setAttachedImage({
          uri: file.uri,
          base64: b64,
          mimeType: file.mimeType || 'application/octet-stream',
          name: file.name,
        });
        setIsTypingInVoice(true);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
    } catch (e) {
      console.warn('[VoiceSupport] Document picker error:', e);
    }
  };

  // Playback-driven captions and session guards; no synthetic typewriter timer.
  const [streamingAiText, setStreamingAiText] = useState('');
  const captureRef = useRef(new VoiceCapture());
  const captureActiveRef = useRef(false);
  const lastBufferAtRef = useRef(0);
  const microphoneRestartsRef = useRef(0);
  const isProcessingRef = useRef(false);
  const activeRef = useRef(false);
  const turnRef = useRef(0);
  const requestRef = useRef<AbortController | null>(null);
  const microphoneStartingRef = useRef<Promise<void> | null>(null);
  const microphonePermissionRef = useRef(false);
  const mutedRef = useRef(isMuted);
  const typingRef = useRef(isTypingInVoice);
  const messagesRef = useRef(messages);
  const voiceStateRef = useRef(voiceState);
  const retryAudioRef = useRef<string | null>(null);
  const microphoneStopRef = useRef<Promise<void> | null>(null);
  const isRequestingPermissionRef = useRef(false);
  mutedRef.current = isMuted;
  typingRef.current = isTypingInVoice || showAttachMenu;
  messagesRef.current = messages;
  voiceStateRef.current = voiceState;

  const isCurrentTurn = (turn: number) => activeRef.current && turnRef.current === turn;
  const foregroundRef = useRef(AppState.currentState !== 'background');
  const canListen = () => activeRef.current && foregroundRef.current && !mutedRef.current && !typingRef.current && !isProcessingRef.current;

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
    try { stream.stop(); } catch {}
  };

  const stopPreview = () => {
    if (!previewRef.current) return;
    previewRef.current.abort();
    previewRef.current = null;
    setPreview(null);
    setLoadingPreview(false);
    void voiceService.stop();
  };

  const previewVoice = async (persona: VoicePersona) => {
    const same = preview === persona;
    stopPreview();
    if (same || silent) return;
    const controller = new AbortController();
    previewRef.current = controller;
    setPreview(persona);
    setLoadingPreview(true);
    const finish = (failed = false) => {
      if (controller.signal.aborted) return;
      previewRef.current = null;
      setPreview(null);
      setLoadingPreview(false);
      if (failed) Alert.alert('Preview unavailable', 'Please try again in a moment.');
    };
    try {
      const res = await apiClient.post('/support/voice/synthesize', {
        text: `Hello, I’m ${VOICE_PERSONAS[persona].name}. What would you like to explore today?`,
        voice_persona: persona,
      }, { signal: controller.signal, timeout: VOICE_SYNTHESIS_TIMEOUT_MS });
      if (controller.signal.aborted) return;
      if (!res.data?.audio_base64) return finish(true);
      await voiceService.speakNeural(res.data.audio_base64,
        () => { if (!controller.signal.aborted) setLoadingPreview(false); },
        () => finish(), () => finish(true));
    } catch { finish(true); }
  };

  useEffect(() => {
    if (!showVoiceSubmenu || !showAttachMenu || silent) stopPreview();
  }, [showVoiceSubmenu, showAttachMenu, silent]);

  const stopMicrophone = () => {
    stopMonitor();
    cancelCaption();
    setPartial('');
    captureActiveRef.current = false;
    if (microphoneStopRef.current) return microphoneStopRef.current;
    const stopping = (async () => {
      try {
        await microphoneStartingRef.current;
        stream.stop();
        // Immediately disengage recording and lock audio session to main loudspeaker with doNotMix
        await setAudioModeAsync({
          allowsRecording: false,
          playsInSilentMode: true,
          shouldRouteThroughEarpiece: false,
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
    stopPreview();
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
          setVoiceError('Microphone access is off. Enable it in settings, or type your message.');
          setVoiceState('idle');
          return;
        }
        if (!isCurrentTurn(turn) || !canListen()) return;
        await setAudioModeAsync({
          playsInSilentMode: true,
          allowsRecording: true,
          shouldRouteThroughEarpiece: false,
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
        setVoiceState('listening');
      } catch (error: any) {
        if (!isCurrentTurn(turn)) return;
        captureActiveRef.current = false;
        console.warn('[VoiceSupport] Microphone start failed', { code: error.code });
        setVoiceState('idle');
        setVoiceError('The microphone could not start. Try again, or type your message.');
      }
    };
    const pending = start();
    microphoneStartingRef.current = pending;
    try { await pending; } finally {
      if (microphoneStartingRef.current === pending) microphoneStartingRef.current = null;
    }
  };

  // Opening voice is ready-to-listen, without a network round trip for a greeting.
  useEffect(() => {
    if (!visible) return;
    activeRef.current = true;
    foregroundRef.current = AppState.currentState !== 'background';
    setListeningHint('');
    setPendingText('');
    microphonePermissionRef.current = false;
    setPermissionDenied(false);
    setVoiceInputText('');
    setAttachedImage(null);
    setShowAttachMenu(false);
    setShowVoiceSubmenu(false);
    mutedRef.current = false;
    typingRef.current = false;
    isProcessingRef.current = false;
    setIsMuted(false);
    microphoneRestartsRef.current = 0;
    setIsTypingInVoice(false);
    setIsCompactView(false);
    setVoiceError(null);
    setActionToast(null);
    retryAudioRef.current = null;
    setStreamingAiText('');
    setVoiceState('idle');
    void startListeningLoop();
    return () => { void cleanupVoiceSession(); };
  }, [visible]);

  // Do not leave a microphone or a delayed response running when the app is backgrounded.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      foregroundRef.current = state === 'active';
      if (isRequestingPermissionRef.current) return;
      if (state === 'background' && activeRef.current) {
        stopPreview();
        microphonePermissionRef.current = false;
        setDynamicStatus(null);
        setStreamingAiText('');
        setPendingText('');
        setAudioLevel(0);
        ++turnRef.current;
        requestRef.current?.abort();
        isProcessingRef.current = false;
        void voiceService.stop();
        void stopMicrophone();
        setVoiceState('idle');
      } else if (state === 'active' && activeRef.current && !mutedRef.current && !typingRef.current) {
        // Returned to foreground while unmuted: resume listening
        void startListeningLoop();
      }
    });
    return () => subscription.remove();
  }, []);

  // Typing/attachments and microphone capture are mutually exclusive.
  useEffect(() => {
    if (!visible) return;
    if (isTypingInVoice || showAttachMenu) {
      if (voiceStateRef.current === 'listening') setVoiceState('idle');
      typingRef.current = true;
      void stopMicrophone();
    } else {
      typingRef.current = false;
      void startListeningLoop();
    }
  }, [isTypingInVoice, showAttachMenu, visible]);

  // Keep a single read-only caption request in flight. Interim text is never a command.
  const requestCaption = async (clip: VoiceCapture, time: number, playback: boolean) => {
    if (captionRef.current || time < captionAt.current || (!playback && !liveCaptions)) return;
    const controller = new AbortController();
    captionRef.current = controller;
    captionAt.current = time + (playback ? 1000 : 1600);
    try {
      const response = await apiClient.post('/support/voice/captions', {
        audio_base64: clip.toWavBase64(playback ? 1.8 : 7),
      }, { signal: controller.signal, timeout: 6000 });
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
    if (!allowInterruption || !microphonePermissionRef.current || mutedRef.current ||
        !isCurrentTurn(turn) || !foregroundRef.current || typingRef.current) return;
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
      if (mutedRef.current || !activeRef.current || !foregroundRef.current || typingRef.current) return;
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
      } catch { stopMonitor(); }
      return;
    }
    if (!captureActiveRef.current || !canListen()) return;
    lastBufferAtRef.current = Date.now();
    microphoneRestartsRef.current = 0;
    try {
      const detection = captureRef.current.append(buffer);
      setAudioLevel(detection.level);
      if (detection.hasSpeech && !heardRef.current) {
        heardRef.current = true;
        Haptics.selectionAsync().catch(() => {});
      }
      if (detection.hasSpeech && detection.lastSpeechAt - detection.firstSpeechAt >= 420 &&
          detection.durationMillis - detection.lastSpeechAt < 180 && !detection.shouldSend) {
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
          durationMs: Math.round(detection.durationMillis), sampleRate: buffer.sampleRate,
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
      setVoiceError('The microphone audio could not be read. Please reopen voice mode.');
    }
  };

  useEffect(() => {
    if (!visible) return;
    const watchdog = setInterval(() => {
      if (!captureActiveRef.current || !canListen() || microphoneStartingRef.current ||
          Date.now() - lastBufferAtRef.current < 8000) return;
      captureActiveRef.current = false;
      console.warn('[VoiceSupport] Microphone idle or stopped delivering audio');
      void stopMicrophone().then(() => {
        if (!canListen()) return;
        if (microphoneRestartsRef.current++ < 2) {
          void startListeningLoop();
        } else {
          setVoiceState('idle');
          setVoiceError('The microphone stopped responding. Retry or type your message.');
        }
      });
    }, 2000);
    return () => clearInterval(watchdog);
  }, [visible]);

  const synthesizeReply = async (reply: string, signal: AbortSignal): Promise<string | null> => {
    if (silent) return null;
    const startedAt = Date.now();
    try {
      const response = await apiClient.post('/support/voice/synthesize', {
        text: voiceText(reply).slice(0, 1000),
        voice_name: 'Kore',
        voice_persona: voicePersona,
      }, { timeout: VOICE_SYNTHESIS_TIMEOUT_MS, signal });
      if (!response.data?.audio_base64) throw new Error('missing_audio');
      return response.data.audio_base64;
    } catch (error: any) {
      if (!signal.aborted) console.warn('[VoiceSupport] Synthesis failed', {
        status: error.response?.status, code: error.code, elapsedMs: Date.now() - startedAt,
      });
      return null;
    }
  };

  const playBridgePhrase = (text: string, audioB64: string, turn: number): Promise<void> => {
    return new Promise<void>((resolve) => {
      if (!isCurrentTurn(turn) || silent) { resolve(); return; }
      const signal = requestRef.current?.signal;
      const finish = () => {
        signal?.removeEventListener('abort', finish);
        if (isCurrentTurn(turn) && !signal?.aborted) {
          setVoiceState('thinking');
          setDynamicStatus('Preparing voice…');
        }
        resolve();
      };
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
        finish
      );
    });
  };

  const playResponse = async (reply: string, neuralAudio: string | number | null, turn: number) => {
    if (!isCurrentTurn(turn)) return;
    const feedback: VoicePlaybackFeedback = {
      onAudioLevel: (level) => { if (isCurrentTurn(turn)) setAudioLevel(level); },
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
      isProcessingRef.current = false;
      setDynamicStatus(null);
      setAudioLevel(0);
      setVoiceState('idle');
      void startListeningLoop();
    };
    const failed = () => {
      if (!isCurrentTurn(turn)) return;
      setListeningHint('Audio unavailable · still listening');
      done();
    };
    setStreamingAiText(reply);
    if (silent) { done(); return; }
    if (neuralAudio !== null) void voiceService.speakNeural(neuralAudio, started, done, failed, feedback);
    else failed();
  };

  /**
   * Stop recording and send audio to backend for transcription and action execution
   */
  const stopAndProcessAudio = async (retryAudio?: string) => {
    if (!activeRef.current || isProcessingRef.current) return;
    isProcessingRef.current = true;
    const turn = ++turnRef.current;
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setVoiceError(null);
    setStreamingAiText('');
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
      const cleanName = (userName || '').replace(/^(mr|mrs|ms|dr|rev|prof)\.?\s+/i, '').trim().split(' ')[0];
      const res = await apiClient.post('/support/voice', {
        audio_base64: base64Audio,
        audio_mime_type: 'audio/wav',
        user_name: cleanName || userName,
        phone: phone || 'Anonymous',
        initial_context: initialContext,
        // Return text and action immediately. Never synthesize a bridge we already have.
        synthesize_audio: false,
        messages: supportHistory(messagesRef.current),
        language,
        voice_persona: voicePersona,
        auto_pilot: overlap === null && !!user && supportType !== 'auth' && autoPilot,
        deep_audit: deepAudit,
      }, { signal: controller.signal, timeout: VOICE_RECOGNITION_TIMEOUT_MS });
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

      if (overlap && ((overlap.playing && !isInterruption(transcript, overlap.playing)) || isPlaybackControl(transcript))) {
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
        setListeningHint("I didn’t catch that. Please say it again.");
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
        onAddMessage(userMsg);
      }

      // Keep proposed actions in chat for review unless Auto-Pilot is explicitly on.
      let card = '';
      if (language === 'en' && isGreeting(transcript) && (!action?.type || action.type === 'general_reply')) {
        reply = 'Hi! How can I help you today?';
        neuralAudio = greetings[voicePersona];
      } else if (supportType === 'auth' && action?.type && action.type !== 'general_reply') {
        reply = 'Sign in before checking or changing your financial records.';
      } else if (action?.type === 'create_transaction' && (overlap !== null || !autoPilot || !user)) {
        const proposal = voiceProposal(action.payload);
        if (proposal) {
          card = `\n[PROPOSED_TRANSACTION: ${JSON.stringify(proposal)}]`;
          reply = `Review the ${formatGHS(proposal.amount)} ${proposal.transaction_type} in chat before saving.`;
        } else {
          reply = 'Please include the amount, wallet and category. Nothing was saved.';
        }
      } else if (action?.type === 'create_transaction' && action.payload) {
        setDynamicStatus('Recording expense…');
        const bridge = getPrecachedBridge('expense', voicePersona, language);
        if (bridge) bridgeDone = playBridgePhrase(bridge.text, bridge.base64, turn);
        const actionPromise = handleExecuteVoiceTransaction(action.payload, turn);
        reply = await actionPromise;
      } else if (action && action.type === 'check_balance') {
        setDynamicStatus('Checking your balances…');
        const bridge = getPrecachedBridge('balance', voicePersona, language);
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
              ) throw new Error('Invalid account balance');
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
        const bridge = getPrecachedBridge('budget', voicePersona, language);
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
                if (!Number.isFinite(budgeted) || !Number.isFinite(spent)) throw new Error('Invalid budget amounts');
                return { budgeted: acc.budgeted + budgeted, spent: acc.spent + spent };
              },
              { budgeted: 0, spent: 0 }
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
        const bridge = getPrecachedBridge('report', voicePersona, language);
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
            const topCatAmt = data.top_expense_category?.amount ? Number(data.top_expense_category.amount) : 0;
            const topCatStr = topCat ? `, with ${topCat} being your top expense at ${topCatAmt.toFixed(0)} Cedis` : '';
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
      onAddMessage(aiMsg);
      // Render the answer immediately. Prepare its audio while the local bridge plays.
      setStreamingAiText(reply);
      if (neuralAudio === null && !silent) {
        if (!bridgeDone) {
          setDynamicStatus('Preparing voice…');
          void startMonitor(reply, turn, true);
        }
        neuralAudio = await synthesizeReply(reply, controller.signal);
      }
      if (bridgeDone) await bridgeDone;
      if (!isCurrentTurn(turn)) return;
      await playResponse(reply, neuralAudio, turn);
    } catch (error: any) {
      if (!isCurrentTurn(turn) || controller.signal.aborted) return;
      console.warn('[VoiceSupport] Recognition failed', {
        status: error.response?.status, code: error.code, elapsedMs: Date.now() - requestStartedAt,
      });
      isProcessingRef.current = false;
      setDynamicStatus(null);
      setVoiceState('idle');
      setVoiceError(retryAudioRef.current
        ? 'Connection interrupted. Your recording is ready to retry.'
        : 'The voice request could not finish. Try again or type your message.');
      setIsCompactView(true);
    }
  };

  /**
   * Handle user typing in Voice Mode (remains in Voice Mode and receives vocal response!)
   */
  const handleSendTypedInVoice = async () => {
    const text = voiceInputText.trim() || (attachedImage ? 'Please help me with this attachment.' : '');
    if (!text || !activeRef.current || isProcessingRef.current) return;

    isProcessingRef.current = true;
    const turn = ++turnRef.current;
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setVoiceError(null);
    retryAudioRef.current = null;
    await voiceService.stop();
    await stopMicrophone();
    if (!isCurrentTurn(turn)) return;
    setVoiceInputText('');
    setIsTypingInVoice(false);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});

    const currentAttachment = attachedImage;
    setAttachedImage(null);

    // 1. Add user message to shared conversation thread
    const userMsg: Message = {
      id: 'msg-' + Date.now(),
      role: 'user',
      content: currentAttachment ? `[Attached: ${currentAttachment.name || 'File'}]\n${text}` : text,
      status: 'sent',
      actions: [],
      imageUri: currentAttachment?.uri,
      attachmentName: currentAttachment?.name,
      image_mime_type: currentAttachment?.mimeType,
    };
    setPendingText(userMsg.content);
    setVoiceState('thinking');

    try {
      // 2. Query chat response
      const cleanName = (userName || '').replace(/^(mr|mrs|ms|dr|rev|prof)\.?\s+/i, '').trim().split(' ')[0];
      const chatPayload: any = {
        messages: [...supportHistory(messagesRef.current), { role: 'user', content: `[VOICE_MODE: Speak concisely in 1-2 short sentences] ${text}` }],
        phone: phone || 'Anonymous',
        user_name: cleanName || userName,
        support_type: supportType,
        voice_persona: voicePersona,
        language: language,
        auto_pilot: !!user && supportType !== 'auth' && autoPilot,
        deep_audit: deepAudit,
      };
      if (currentAttachment) {
        chatPayload.image_base64 = currentAttachment.base64;
        chatPayload.image_mime_type = currentAttachment.mimeType;
        chatPayload.messages[chatPayload.messages.length - 1].image_mime_type = currentAttachment.mimeType;
      }

      const chatRes = await apiClient.post('/support/chat', chatPayload, { signal: controller.signal });
      if (!isCurrentTurn(turn)) return;

      const reply = chatRes.data?.response?.trim();
      if (!reply) throw new Error('Empty chat reply');
      setPendingText('');
      onAddMessage(userMsg);

      // 4. Add AI response to shared conversation thread
      const aiMsg: Message = {
        id: 'ai-' + Date.now(),
        role: 'model',
        content: reply,
        status: 'sent',
        actions: [],
      };
      onAddMessage(aiMsg);
      const spoken = voiceText(reply) || 'Review the details in chat.';
      setStreamingAiText(spoken);
      setDynamicStatus('Preparing voice…');
      const neuralAudioB64 = await synthesizeReply(spoken, controller.signal);
      if (!isCurrentTurn(turn)) return;
      await playResponse(spoken, neuralAudioB64, turn);
    } catch {
      if (!isCurrentTurn(turn) || controller.signal.aborted) return;
      isProcessingRef.current = false;
      setDynamicStatus(null);
      setVoiceState('idle');
      setPendingText('');
      setVoiceInputText(text);
      setAttachedImage(currentAttachment);
      typingRef.current = true;
      setIsTypingInVoice(true);
      setVoiceError('Your message could not be sent. It is ready to retry.');
    }
  };

  /**
   * Execute voice-parsed transaction against backend
   */
  const handleExecuteVoiceTransaction = async (payload: any, turn: number): Promise<string> => {
    try {
      const proposal = voiceProposal(payload);
      if (!proposal) return 'Please include the amount and category. Nothing was saved.';
      const numericAmount = proposal.amount;
      const wallets = accounts || (await profileGet(user?.id, '/accounts/')).data;
      const options = categories || (await profileGet(user?.id, '/categories/')).data;
      if (!isCurrentTurn(turn)) return '';
      const match = resolveProposal(proposal, wallets, options);
      if (!match || !proposal.wallet_name) {
        return 'I need a specific wallet and category. Nothing was saved. Please use the transaction form.';
      }
      const { account_id: targetAccountId, category_id: targetCategoryId } = match;
      const txDateStr = new Date().toISOString().split('T')[0];
      const txType = payload.type === 'income' ? 'income' : 'expense';
      const txDesc = (payload.description || payload.category || 'Voice expense').trim();

      const txPayload = {
        account_id: targetAccountId,
        category_id: targetCategoryId,
        amount: numericAmount,
        transaction_type: txType,
        description: txDesc,
        transaction_date: txDateStr,
        client_id: uuid.v4().toString(),
        notes: JSON.stringify({ source: 'voice_assistant' }),
      };

      if (!isCurrentTurn(turn)) return '';
      await profilePost(user?.id, '/transactions/', txPayload);

      // Invalidate all related caches across the app so changes reflect immediately!
      queryClient.invalidateQueries({ queryKey: ['transactions'] });
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      queryClient.invalidateQueries({ queryKey: ['budgets'] });
      queryClient.invalidateQueries({ queryKey: ['reports'] });
      queryClient.invalidateQueries({ queryKey: ['support-insights'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });

      if (!isCurrentTurn(turn)) return '';
      const formatted = formatGHS(numericAmount);
      setActionToast({
        title: `Recorded ${formatted} ${txType === 'income' ? 'Received' : 'Spent'}`,
        description: `${txDesc} • ${payload.category || 'General'}`,
      });
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      return `Recorded ${formatted.replace(/[₵\s]/g, '')} Ghana cedis as ${txType} for ${txDesc}.`;
    } catch (e: any) {
      if (!isCurrentTurn(turn)) return '';
      console.warn('[VoiceSupport] Voice transaction could not be confirmed');
      setActionToast({
        title: 'Could not record expense',
        description: 'Check your transactions before trying again.',
      });
      return 'I could not confirm that the transaction was saved. Please check your transactions before trying again.';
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
    retryAudioRef.current = null;
    setPendingText('');
    setInterruptedTrigger((prev) => prev + 1);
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

  const handleOrbPress = () => {
    if (voiceState === 'speaking' || voiceState === 'thinking') interruptResponse();
  };

  const handleClose = () => {
    setShowAttachMenu(false);
    setShowVoiceSubmenu(false);
    void cleanupVoiceSession();
    onClose();
  };

  const handleToggleMute = () => {
    const next = !mutedRef.current;
    mutedRef.current = next;
    setIsMuted(next);
    setVoiceError(null);
    if (next) {
      void stopMicrophone();
      if (voiceStateRef.current === 'listening') setVoiceState('idle');
    } else {
      void startListeningLoop();
    }
  };

  const enterTyping = () => {
    setVoiceError(null);
    setListeningHint('');
    setPermissionDenied(false);
    typingRef.current = true;
    setIsTypingInVoice(true);
    retryAudioRef.current = null;
    void stopMicrophone();
    if (isProcessingRef.current) void interruptResponse();
  };

  const cancelTyping = () => {
    setVoiceError(null);
    setVoiceInputText('');
    setAttachedImage(null);
    setIsTypingInVoice(false);
  };
  const retryLabel = retryAudioRef.current
    ? 'Retry audio' : permissionDenied ? 'Settings' : isTypingInVoice ? 'Retry send' : 'Retry mic';
  const openVoiceOptions = (persona: boolean) => {
    voiceInputRef.current?.blur();
    typingRef.current = true;
    void stopMicrophone();
    if (isProcessingRef.current) void interruptResponse();
    setShowVoiceSubmenu(persona);
    setShowAttachMenu(true);
  };
  const canCancel = !isTypingInVoice && !voiceError && (voiceState === 'speaking' || voiceState === 'thinking');
  const orbLabel = voiceState === 'speaking' ? 'Interrupt response' : 'Cancel response';
  const orb = (size: number) => {
    const visual = <VoiceOrb state={isTypingInVoice ? 'idle' : voiceState} audioLevel={audioLevel}
      size={size} interruptedTrigger={interruptedTrigger} />;
    return canCancel ? (
      <TouchableOpacity activeOpacity={0.88} onPress={handleOrbPress}
        accessibilityRole="button" accessibilityLabel={orbLabel}>{visual}</TouchableOpacity>
    ) : visual;
  };
  const statusLabel = voiceError ? 'Voice paused'
    : showAttachMenu ? 'Microphone paused'
    : isTypingInVoice ? 'Mic paused while you type'
    : voiceState === 'speaking' ? monitoring ? 'Speaking · mic on · speak to interrupt' : 'Speaking'
    : monitoring ? 'Preparing voice · mic on'
    : voiceState === 'thinking' ? dynamicStatus || 'Understanding…'
    : isMuted ? 'Microphone muted'
    : voiceState === 'listening' ? heardSpeech ? 'Hearing you…'
      : listeningHint || 'Listening · hands-free'
    : 'Getting ready…';

  const height = availableHeight || 740;
  const compactHeader = height < 420 || (isTypingInVoice && height < 450);
  // Leave space for mic status, captions, system insets and any pending attachment.
  const room = height - insets.top - Math.max(insets.bottom, 10) - (compactHeader ? 56 : 120)
    - (attachedImage ? 116 : 76);
  const orbSize = Math.max(52, Math.min(isTypingInVoice ? 126 : 164, Math.floor((room - 106) / 1.48)));
  const last = messages[messages.length - 1];
  const previousAnswer = last?.role === 'model' && last.id !== 'default_greeting' ? voiceText(last.content) : '';
  const caption = partial || pendingText || streamingAiText || (voiceState === 'thinking' || listeningHint ? '' : previousAnswer)
    || (isTypingInVoice ? 'What would you like to ask?' : '');
  const status = (
    <View style={styles.statusRow}>
      {(isTypingInVoice || isMuted) && <MicOff size={16} color="#b1e9d2" />}
      <Text accessibilityLiveRegion="polite" style={styles.voiceStatus}>{silent ? 'Quiet · ' : ''}{statusLabel}</Text>
    </View>
  );

  return (
    <Modal
      visible={visible}
      animationType="fade"
      transparent={false}
      onRequestClose={() => {
        if (showVoiceSubmenu) setShowVoiceSubmenu(false);
        else if (showAttachMenu) setShowAttachMenu(false);
        else if (isTypingInVoice) cancelTyping();
        else handleClose();
      }}
    >
      {/* Measure the whole modal before autoFocus. Padding uses only the keyboard overlap
          left after Android resizes the window. The transcript yields space to the composer. */}
      <KeyboardAvoidingView
        behavior="padding"
        keyboardVerticalOffset={0}
        style={styles.container}
      >
        <LinearGradient colors={['#073d33', '#105845', '#032a23']} style={StyleSheet.absoluteFill} />
        <SafeAreaView edges={['left', 'right']} style={styles.safeArea}
          onLayout={event => setAvailableHeight(event.nativeEvent.layout.height)}>
          {!shortComposer && (
            <SupportHeader mode="Voice" top={insets.top} onBack={handleClose} onSwitch={handleClose}
              compact={compactHeader}
              onOptions={() => openVoiceOptions(true)}>
              {!isTypingInVoice && <TouchableOpacity onPress={() => setIsCompactView(value => !value)}
                style={styles.transcriptToggle} accessibilityRole="button"
                accessibilityLabel={isCompactView ? 'Hide transcript' : 'Show transcript'}
                accessibilityState={{ selected: isCompactView }}>
                <MessageSquare size={21} color={isCompactView ? '#80f5c9' : '#fff'} />
              </TouchableOpacity>}
            </SupportHeader>
          )}
          {voiceError && !shortComposer && (
            <View style={styles.errorPanel}>
              <Text style={{ color: controlInk, flex: 1, fontSize: 13, lineHeight: 20 }}>{voiceError}</Text>
              <TouchableOpacity onPress={() => {
                if (isTypingInVoice) { void handleSendTypedInVoice(); return; }
                if (permissionDenied) { void Linking.openSettings().catch(() => Alert.alert('Open Settings', 'Allow microphone access for CediSmart.')); return; }
                if (retryAudioRef.current) { void stopAndProcessAudio(retryAudioRef.current); return; }
                setVoiceError(null);
                mutedRef.current = false;
                setIsMuted(false);
                void startListeningLoop();
              }} style={[styles.transcriptToggle, { width: 86, minHeight: 54 }]} accessibilityRole="button" accessibilityLabel={retryLabel}>
                <RefreshCw size={20} color={'#80f5c9'} />
                <Text style={{ color: controlInk, fontSize: 12 }}>{retryLabel}</Text>
              </TouchableOpacity>
            </View>
          )}

          {(!isCompactView || isTypingInVoice) ? (
            <Animated.View entering={FadeInDown.duration(230)} style={styles.centerOrbWrapper}>
              {!shortComposer && !(voiceError && height < 500) && (
                orb(voiceError ? Math.min(orbSize, 68) : orbSize)
              )}
              {!shortComposer && status}
              {!!caption && !shortComposer && !voiceError && (
                <Text numberOfLines={height < 420 ? 2 : 4} ellipsizeMode={voiceState === 'speaking' ? 'head' : 'tail'}
                  style={[styles.caption, height < 470 && { fontSize: 17, lineHeight: 22, marginTop: 6 }]}>
                  {display(caption)}
                </Text>
              )}
              {captionFailed && !shortComposer && <Text style={styles.voiceStatus}>Live captions unavailable</Text>}
              {actionToast && !isTypingInVoice && <Text style={styles.toastTitle}>{display(actionToast.title)}</Text>}
            </Animated.View>
          ) : (
            <View style={styles.transcriptContainer}>
              <ScrollView
                ref={scrollViewRef}
                style={styles.transcriptScroll}
                contentContainerStyle={styles.transcriptContent}
                showsVerticalScrollIndicator={false}
                onContentSizeChange={() => scrollViewRef.current?.scrollToEnd({ animated: true })}
              >
                {messages.map((msg, idx) => {
                  if (msg.id === 'default_greeting') return null;
                  const displayText = msg.role === 'model' ? voiceText(msg.content) || 'Review the details in chat.' : msg.content;

                  if (msg.role === 'user') {
                    return (
                      <View key={msg.id || idx} style={styles.userBubbleWrapper}>
                        <View style={styles.userBubble}>
                          <Text style={styles.userBubbleText}>{display(displayText)}</Text>
                        </View>
                      </View>
                    );
                  }

                  return (
                    <View key={msg.id || idx} style={styles.aiMessageWrapper}>
                      <Text style={[styles.aiMessageText, { color: controlInk }]}>{display(displayText)}</Text>
                    </View>
                  );
                })}
                {!!partial && <Text style={styles.userBubbleText}>{display(partial)}</Text>}
                {!!pendingText && (
                  <View style={styles.userBubbleWrapper}>
                    <View style={styles.userBubble}><Text style={styles.userBubbleText}>{display(pendingText)}</Text></View>
                  </View>
                )}
              </ScrollView>

              {/* Anchored Mini Voice Orb right above bottom controls */}
              <View style={styles.miniOrbWrapper}>
                {orb(64)}
                {status}
              </View>
            </View>
          )}

          {/* '+' Attachment & Voice Selection Popup Menu */}
          {showAttachMenu && (
            <>
              <TouchableWithoutFeedback
                onPress={() => {
                  setShowAttachMenu(false);
                  setShowVoiceSubmenu(false);
                }}
              >
                <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,22,18,0.55)' }]} />
              </TouchableWithoutFeedback>

              <View style={[styles.attachMenuContainer, { bottom: Math.max(84, insets.bottom + 68), maxHeight: Math.max(100, height - insets.top - insets.bottom - 96) }]}>
                <BlurView
                  intensity={Platform.OS === 'ios' ? 85 : 100}
                  tint="dark"
                  style={styles.attachMenuBlur}
                >
                  <ScrollView keyboardShouldPersistTaps="handled" bounces={false}>
                  {!showVoiceSubmenu ? (
                    <>
                      {/* Camera Option */}
                      <TouchableOpacity
                        activeOpacity={0.7}
                        onPress={handleLaunchCamera}
                        style={styles.attachMenuItem}
                      >
                        <View style={styles.attachMenuIconBadge}>
                          <Camera size={19} color="#F3F4F6" />
                        </View>
                        <Text style={styles.attachMenuText}>Camera</Text>
                      </TouchableOpacity>

                      {/* Photos Option */}
                      <TouchableOpacity
                        activeOpacity={0.7}
                        onPress={handlePickPhotos}
                        style={styles.attachMenuItem}
                      >
                        <View style={styles.attachMenuIconBadge}>
                          <ImageIcon size={19} color="#F3F4F6" />
                        </View>
                        <Text style={styles.attachMenuText}>Photos</Text>
                      </TouchableOpacity>

                      {/* Files Option */}
                      <TouchableOpacity
                        activeOpacity={0.7}
                        onPress={handlePickDocument}
                        style={styles.attachMenuItem}
                      >
                        <View style={styles.attachMenuIconBadge}>
                          <Paperclip size={19} color="#F3F4F6" />
                        </View>
                        <Text style={styles.attachMenuText}>Files</Text>
                      </TouchableOpacity>

                      <View
                        style={{
                          height: StyleSheet.hairlineWidth,
                          backgroundColor: 'rgba(255, 255, 255, 0.18)',
                          marginVertical: 4,
                          marginHorizontal: 8,
                        }}
                      />

                      {/* Select Voice > Option */}
                      <TouchableOpacity
                        activeOpacity={0.7}
                        onPress={() => {
                          Haptics.selectionAsync().catch(() => {});
                          setShowVoiceSubmenu(true);
                        }}
                        style={styles.attachMenuItem}
                      >
                        <View style={styles.attachMenuIconBadge}>
                          <Volume2 size={19} color="#F3F4F6" />
                        </View>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <Text style={styles.attachMenuText}>Select Voice</Text>
                          <ChevronRight size={16} color="#9CA3AF" />
                        </View>
                      </TouchableOpacity>
                    </>
                  ) : (
                    <>
                      {/* Back Header to Main Menu */}
                      <TouchableOpacity
                        activeOpacity={0.7}
                        onPress={() => {
                          Haptics.selectionAsync().catch(() => {});
                          setShowVoiceSubmenu(false);
                        }}
                        style={[
                          styles.attachMenuItem,
                          {
                            borderBottomWidth: StyleSheet.hairlineWidth,
                            borderBottomColor: 'rgba(255, 255, 255, 0.18)',
                            paddingBottom: 8,
                            marginBottom: 4,
                          },
                        ]}
                      >
                        <ChevronLeft size={18} color="#9CA3AF" style={{ marginRight: 6 }} />
                        <Text style={[styles.attachMenuText, { fontWeight: '700', flex: 1 }]}>
                          Voice settings
                        </Text>
                      </TouchableOpacity>

                      <View style={styles.setting}>
                        <Text style={styles.settingLabel}>Quiet mode</Text>
                        <Switch accessibilityLabel="Quiet mode" disabled={hideAmounts} value={silent} onValueChange={onQuiet} />
                      </View>
                      <View style={styles.setting}>
                        <Text style={styles.settingLabel}>Hide amounts</Text>
                        <Switch accessibilityLabel="Hide amounts in voice" value={hideAmounts} onValueChange={onPrivacy} />
                      </View>
                      <View style={styles.setting}>
                        <Text style={styles.settingLabel}>Live captions</Text>
                        <Switch accessibilityLabel="Live captions" value={liveCaptions} onValueChange={setLiveCaptions} />
                      </View>
                      <View style={styles.setting}>
                        <Text style={styles.settingLabel}>Speak to interrupt</Text>
                        <Switch accessibilityLabel="Speak to interrupt" value={allowInterruption} onValueChange={setAllowInterruption} />
                      </View>
                      <Text style={styles.settingHelp}>
                        Captions send short speech clips to CediSmart. Speak to interrupt also uses the mic during replies. Headphones work best.
                      </Text>
                      {silent && <Text style={styles.settingHelp}>Sound and previews are off in quiet or private mode.</Text>}
                      {/* Previewing never changes the selected voice. */}
                      {(['akosua', 'kwame', 'esi'] as VoicePersona[]).map((key) => {
                        const p = VOICE_PERSONAS[key];
                        const isSelected = voicePersona === key;
                        return (
                          <View key={key} style={{ flexDirection: 'row', alignItems: 'center' }}>
                          <TouchableOpacity
                            accessibilityRole="radio" accessibilityState={{ checked: isSelected }}
                            accessibilityLabel={p.name} activeOpacity={0.7}
                            onPress={() => {
                              Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                              onPersona(key);
                              setShowVoiceSubmenu(false);
                              setShowAttachMenu(false);
                            }}
                            style={[
                              styles.attachMenuItem, { flex: 1 },
                              isSelected && {
                                backgroundColor: 'rgba(74, 222, 128, 0.14)',
                                borderRadius: 12,
                              },
                            ]}
                          >
                            {/* Radio Button Circle */}
                            <View
                              style={{
                                width: 18,
                                height: 18,
                                borderRadius: 9,
                                borderWidth: 2,
                                borderColor: isSelected ? '#4ade80' : '#6B7280',
                                alignItems: 'center',
                                justifyContent: 'center',
                                marginRight: 10,
                              }}
                            >
                              {isSelected && (
                                <View
                                  style={{
                                    width: 8,
                                    height: 8,
                                    borderRadius: 4,
                                    backgroundColor: '#4ade80',
                                  }}
                                />
                              )}
                            </View>
                            <View style={{ flex: 1 }}>
                              <Text
                                style={[
                                  styles.attachMenuText,
                                  isSelected && { color: '#4ade80', fontWeight: '700' },
                                ]}
                              >
                                {p.label}
                              </Text>
                              <Text style={{ fontSize: 11, color: '#9CA3AF', marginTop: 1 }}>
                                {p.desc}
                              </Text>
                            </View>
                          </TouchableOpacity>
                          {!silent && <TouchableOpacity onPress={() => void previewVoice(key)} style={styles.transcriptToggle}
                            accessibilityRole="button" accessibilityLabel={preview === key ? 'Stop preview' : `Preview ${p.name}`}>
                            {preview !== key ? <Volume2 size={19} color="#cbffea" /> : loadingPreview ?
                              <ActivityIndicator color="#cbffea" /> : <Square color="#cbffea" size={16} />}
                          </TouchableOpacity>}
                          </View>
                        );
                      })}
                    </>
                  )}
                  </ScrollView>
                </BlurView>
              </View>
            </>
          )}

          {/* Voice controls */}
          {isTypingInVoice ? (
            /* In-Voice Mode Text Input Bar (Keyboard does NOT exit voice mode) */
              <View style={[styles.inlineTypeBar, { paddingBottom: shortComposer ? 6 : Math.max(insets.bottom, 10) }]}>
                {attachedImage && (
                  <View style={styles.attachPreviewRow}>
                    <View style={styles.attachPreviewChip}>
                      <Paperclip size={13} color="#10B981" />
                      <Text style={styles.attachPreviewText} numberOfLines={1}>
                        {hideAmounts ? 'Attachment hidden' : attachedImage.name || 'Attached Media'}
                      </Text>
                      <TouchableOpacity
                        onPress={() => setAttachedImage(null)}
                        hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                      >
                        <X size={13} color="#9CA3AF" />
                      </TouchableOpacity>
                    </View>
                  </View>
                )}

                <View style={styles.inlineTypeCapsule}>
                  <TouchableOpacity
                    onPress={cancelTyping}
                    style={styles.inlineCancelBtn}
                    accessibilityLabel="Cancel typing"
                  >
                    <X size={19} color="#153a30" />
                  </TouchableOpacity>

                  <TextInput
                    ref={voiceInputRef}
                    style={styles.inlineTextInput}
                    accessibilityLabel="Message in voice mode"
                    submitBehavior="submit"
                    placeholder="Ask CediSmart..."
                    placeholderTextColor="#59766e"
                    value={voiceInputText}
                    onChangeText={value => { setVoiceInputText(value); setVoiceError(null); }}
                    onSubmitEditing={handleSendTypedInVoice}
                    returnKeyType="send"
                    autoFocus
                  />

                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={handleSendTypedInVoice}
                    disabled={!voiceInputText.trim() && !attachedImage}
                    style={[styles.inlineSendBtn, !voiceInputText.trim() && !attachedImage && { opacity: 0.5 }]}
                    accessibilityLabel="Send query"
                  >
                    <ArrowUp size={21} color="white" />
                  </TouchableOpacity>
                </View>
              </View>
          ) : (
            /* Hands-free controls */
            <View style={[styles.bottomBar, { paddingBottom: Math.max(insets.bottom, 16) }]}>
              <View style={styles.askPill}>
                <TouchableOpacity
                  accessibilityRole="button" accessibilityLabel="Attachments and voice options"
                  style={{ width: 44, height: 48, alignItems: 'center', justifyContent: 'center' }}
                  onPress={() => openVoiceOptions(false)}
                >
                  <Plus size={20} color={controlInk} />
                </TouchableOpacity>
                <TouchableOpacity onPress={enterTyping} accessibilityRole="button" accessibilityLabel="Type in voice mode"
                  style={{ flex: 1, minHeight: 48, justifyContent: 'center' }}>
                  <Text numberOfLines={1} style={[styles.askPillText, { color: controlInk }]}>Ask CediSmart…</Text>
                </TouchableOpacity>
              </View>

              {/* Mute / Unmute Button */}
              <TouchableOpacity
                onPress={handleToggleMute}
                activeOpacity={0.8}
                style={[styles.muteBtn, isMuted && styles.mutedActive]}
                accessibilityLabel={isMuted ? 'Unmute microphone' : 'Mute microphone'}
              >
                {isMuted ? (
                  <MicOff size={22} color="#f43f5e" />
                ) : (
                  <Mic size={22} color={controlInk} />
                )}
              </TouchableOpacity>

              {/* Return to the shared chat. */}
              <TouchableOpacity
                onPress={handleClose}
                activeOpacity={0.85}
                style={styles.closeBtn}
                accessibilityLabel="Close voice mode"
              >
                <X size={22} color="#073d33" />
              </TouchableOpacity>
            </View>
          )}
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  voiceStatus: { flexShrink: 1, color: '#b1e9d2', fontSize: 13, lineHeight: 19, fontWeight: '500', textAlign: 'center' },
  statusRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 16 },
  caption: { color: '#fff', fontSize: 21, fontWeight: '500', letterSpacing: -0.5, lineHeight: 29, textAlign: 'center',
    maxWidth: 550, paddingHorizontal: 24, marginTop: 15, flexShrink: 1 },
  transcriptToggle: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  errorPanel: { marginHorizontal: 20, padding: 12, borderRadius: 16, backgroundColor: 'rgba(16,185,129,0.12)', flexDirection: 'row', alignItems: 'center', gap: 8 },
  container: { flex: 1, backgroundColor: '#032a23' },
  safeArea: { flex: 1 },
  centerOrbWrapper: { flex: 1, minHeight: 0, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  transcriptContainer: {
    flex: 1,
    minHeight: 0,
    overflow: 'hidden',
    justifyContent: 'space-between',
  },
  transcriptScroll: {
    flex: 1,
    paddingHorizontal: 24,
  },
  transcriptContent: {
    paddingTop: 24,
    paddingBottom: 24,
  },
  userBubbleWrapper: {
    alignItems: 'flex-end',
    marginBottom: 16,
  },
  userBubble: {
    backgroundColor: '#064e3b', // CediSmart signature deep emerald
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 22,
    maxWidth: '82%',
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.25)',
  },
  userBubbleText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontFamily: 'Inter_500Medium',
  },
  aiMessageWrapper: {
    alignItems: 'flex-start',
    marginBottom: 20,
    maxWidth: '92%',
  },
  aiMessageText: {
    color: '#FFFFFF',
    fontSize: 18,
    lineHeight: 28,
    fontFamily: 'Inter_400Regular',
  },
  miniOrbWrapper: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
  },
  toastTitle: {
    fontFamily: 'Inter_700Bold',
    fontSize: 12,
    color: '#FFFFFF',
  },
  setting: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44, paddingHorizontal: 8 },
  settingLabel: { flexShrink: 1, color: '#fff', fontSize: 15, fontWeight: '500' },
  settingHelp: { color: '#bddbd2', fontSize: 12, lineHeight: 17, margin: 8 },
  attachMenuContainer: {
    position: 'absolute',
    left: 16,
    zIndex: 999,
    width: 304, maxWidth: '92%',
    borderRadius: 26,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.45,
    shadowRadius: 20,
    elevation: 16,
  },
  attachMenuBlur: {
    padding: 8,
    flexShrink: 1,
    backgroundColor: '#043129',
  },
  attachMenuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 16,
  },
  attachMenuIconBadge: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  attachMenuText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontFamily: 'Inter_500Medium',
  },
  attachPreviewRow: {
    paddingBottom: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  attachPreviewChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#073d33',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
    borderRadius: 16,
    paddingHorizontal: 10,
    paddingVertical: 5,
    maxWidth: '80%',
    gap: 6,
  },
  attachPreviewText: {
    color: '#E5E7EB',
    fontSize: 12,
    fontFamily: 'Inter_400Regular',
    flexShrink: 1,
  },
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingTop: 8,
  },
  askPill: {
    flex: 1,
    height: 52,
    borderRadius: 26,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 5,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    marginRight: 12,
  },
  askPillText: {
    fontSize: 14,
    color: '#9CA3AF',
    marginLeft: 0,
    fontFamily: 'Inter_400Regular',
  },
  muteBtn: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    marginRight: 12,
  },
  mutedActive: {
    backgroundColor: 'rgba(244, 63, 94, 0.2)',
    borderColor: 'rgba(244, 63, 94, 0.4)',
  },
  closeBtn: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  inlineTypeBar: {
    flexShrink: 0,
    paddingHorizontal: 16,
    paddingTop: 8,
    width: '100%',
  },
  inlineTypeCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 56,
    paddingHorizontal: 5,
    borderRadius: 28,
    backgroundColor: '#fff',
    borderWidth: 2,
    borderColor: '#43ce99',
  },
  inlineCancelBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 6,
  },
  inlineTextInput: {
    flex: 1,
    height: '100%',
    color: '#153a30',
    fontSize: 15,
    fontFamily: 'Inter_400Regular',
    paddingHorizontal: 4,
  },
  inlineSendBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#07634f',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 6,
  },
});
