import { getChats, syncChats } from '../../services/accountSync';
import { transcript, reconcile } from '../../services/conversations';
import { usePrivacy } from '../../stores/privacyStore';
import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  Modal,
  TextInput,
  TextInputInstance,
  TouchableOpacity,
  ScrollView,
  ScrollViewInstance,
  KeyboardAvoidingView,
  Platform,
  AppState,
  ActivityIndicator,
  Alert,
  Clipboard,
  Image,
  Linking,
  StyleSheet,
  Keyboard,
  PanResponder,
  Switch,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  X,
  ArrowUp,
  ArrowDown,
  PanelLeft,
  AudioLines,
  ChevronDown,
  ChevronUp,
  Edit3,
  Check,
  Sparkles,
  AlertCircle,
  Plus,
  Camera,
  Key,
  ExternalLink,
  RefreshCw,
  Stethoscope,
  Zap,
  CheckCircle2,
  BookOpen,
  ArrowUpRight,
  PieChart,
  MessageSquare,
  RotateCcw,
  Search,
  Trash2,
  Mic,
  Volume2,
  Square,
  Eye, EyeOff, Pin, PinOff, Reply,
  Landmark,
  ImageIcon,
  Paperclip,
} from 'lucide-react-native';
import apiClient, { profileDelete, profileGet, profilePost } from '../../api/client';
import { useAuthStore } from '../../stores/authStore';
import { useThemeStore } from '../../stores/themeStore';
import { queueFor, useOfflineStore } from '../../stores/offlineStore';
import { syncOwnerQueue } from '../../hooks/useOfflineSync';
import AsyncStorage from '@react-native-async-storage/async-storage';
import uuid from 'react-native-uuid';
import { GlassSurface } from '../glass/GlassSurface';
import { VoiceSupportModal, VoicePersona, VOICE_PERSONAS } from '../voice/VoiceSupportModal';
import { tryVoiceSave, VoiceSavePayload } from '../../services/voiceTransaction';
import Animated, { FadeInDown, FadeIn } from 'react-native-reanimated';
import { ReplyGesture } from './ReplyGesture';
import { streamReply } from '../../services/supportStream';
import { privateText, topicFor, suggestions } from '../../services/liveSupport';
import { SupportInsights } from './SupportInsights';
import { AssistantButton, AssistantPicker, palette, lift, circle } from './AssistantKit';
import { CallSummary, Dictation, MessageMenu, Reaction, Typing } from './ChatExtras';
import { useMiniCall } from '../voice/FloatingCallBar';
import { assistantReaction, isAssistant } from '../../services/assistant';
import { Home, LayoutGrid, Phone, AlignLeft } from 'lucide-react-native';
import { proposalWallet, resolveProposal, restoreSessions, supportHistory, voiceText } from '../../services/supportUi';
import { VOICE_SYNTHESIS_TIMEOUT_MS } from '../../services/voiceSession';
import { voiceService } from '../../services/voiceService';
import { formatGHS } from '../../utils/currency';

export interface ProposedTx {
  amount: number;
  transaction_type: 'expense' | 'income';
  category_name: string;
  wallet_name?: string;
  description?: string;
  transaction_date?: string;
}

export interface AutonomousTx {
  id: string;
  amount: number;
  transaction_type: string;
  category_name: string;
  wallet_name?: string;
  description?: string;
  transaction_date?: string;
}

export interface ProposedBudget {
  category_name: string;
  monthly_limit: number;
}

export function parseAssistantInteractivePayloads(content: string) {
  let cleanText = content;
  const proposedTxs: ProposedTx[] = [];
  const autonomousTxs: AutonomousTx[] = [];
  const proposedBudgets: ProposedBudget[] = [];

  // 1. Extract all proposed transactions
  const propTxRegex = /\[PROPOSED_TRANSACTION:\s*(\{[\s\S]*?\})\]/g;
  let match: RegExpExecArray | null;
  while ((match = propTxRegex.exec(content)) !== null) {
    try {
      const parsed = JSON.parse(match[1]);
      if (parsed && Number.isFinite(Number(parsed.amount)) && Number(parsed.amount) > 0 &&
          ['category_name', 'description', 'wallet_name', 'transaction_date'].every(k => parsed[k] == null || typeof parsed[k] === 'string')) {
        proposedTxs.push(parsed);
      }
    } catch {}
  }
  cleanText = cleanText.replace(/\[PROPOSED_TRANSACTION:\s*\{[\s\S]*?\}\]/g, '');

  // 2. Extract all autonomous transactions
  const autoTxRegex = /\[AUTONOMOUS_TRANSACTION:\s*(\{[\s\S]*?\})\]/g;
  while ((match = autoTxRegex.exec(content)) !== null) {
    try {
      const parsed = JSON.parse(match[1]);
      if (parsed && Number.isFinite(Number(parsed.amount)) && Number(parsed.amount) > 0 &&
          ['category_name', 'description', 'wallet_name', 'transaction_date'].every(k => parsed[k] == null || typeof parsed[k] === 'string')) {
        autonomousTxs.push(parsed);
      }
    } catch {}
  }
  cleanText = cleanText.replace(/\[AUTONOMOUS_TRANSACTION:\s*\{[\s\S]*?\}\]/g, '');

  // 3. Extract all proposed budgets
  const propBudgetRegex = /\[PROPOSED_BUDGET:\s*(\{[\s\S]*?\})\]/g;
  while ((match = propBudgetRegex.exec(content)) !== null) {
    try {
      const parsed = JSON.parse(match[1]);
      if (parsed && typeof parsed.category_name === 'string' && Number(parsed.monthly_limit) > 0) {
        proposedBudgets.push(parsed);
      }
    } catch {}
  }
  cleanText = cleanText.replace(/\[PROPOSED_BUDGET:\s*\{[\s\S]*?\}\]/g, '');

  // Clean extra blank lines
  cleanText = cleanText.replace(/\n{3,}/g, '\n\n').trim();

  return {
    cleanText,
    proposedTxs,
    autonomousTxs,
    proposedBudgets,
    proposedTx: proposedTxs[0] || null,
    autonomousTx: autonomousTxs[0] || null,
    proposedBudget: proposedBudgets[0] || null,
  };
}

export type ActionTag =
  | 'GENERATE_MOMO_KEY'
  | 'OPEN_SHORTCUTS'
  | 'SYNC_OFFLINE_QUEUE'
  | 'HEAL_APP'
  | 'NAV_ADD_EXPENSE'
  | 'NAV_BUDGETS'
  | 'NAV_TRANSACTIONS'
  | 'REPORT_PROBLEM'
  | 'PROBLEM_RESOLVED';

export interface Message {
  id: string;
  reaction?: string;
  assistantReaction?: string;
  call?: { since: number; seconds: number; persona: VoicePersona; ids: string[] };
  role: 'user' | 'model';
  content: string;
  imageUri?: string;
  attachmentName?: string;
  quote?: string;
  stopped?: boolean;
  transactionIds?: string[];
  voiceRecovery?: VoiceSavePayload;
  savedCards?: string[];
  image_base64?: string;
  image_mime_type?: string;
  actions?: ActionTag[];
  status?: 'sending' | 'sent' | 'failed';
}

export interface ChatSession {
  pinned?: boolean;
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: Message[];
}

interface TicketStatusData {
  issue_number: number;
  state: string;
  title: string;
  issue_url: string;
  labels: string[];
  user_status?: string;
  status_label?: string;
  status_description?: string;
  stage_step?: number;
}

export interface SupportModalProps {
  visible: boolean;
  onClose: () => void;
  phone?: string;
  userName?: string;
  supportType?: 'auth' | 'general';
  screenContext?: 'dashboard' | 'budgets' | 'transactions' | 'settings' | 'auth';
  navigation?: any;
  startNewChatOnOpen?: boolean;
}

export const OFFLINE_HELP_GUIDES = [
  {
    title: 'How to Record an Expense',
    summary: 'Tap "+ Add Expense" from Home. Enter the amount, choose Cash, MoMo, or Bank, and select a category.',
  },
  {
    title: 'Understanding Tracked Balance',
    summary: 'Your Tracked Balance reflects your starting balance plus income minus recorded expenses across all active accounts.',
  },
  {
    title: 'Mobile Money Auto-Sync',
    summary: 'On Android, open SMS Auto-Sync in Accounts to set up new MoMo alerts. On iPhone, configure an Apple Shortcuts message automation.',
  },
  {
    title: 'Offline Mode & Queue',
    summary: 'Transactions recorded without internet are stored safely on your phone and automatically upload when reconnected.',
  },
  {
    title: 'Reconciling Cash Balances',
    summary: 'Count your physical cash, go to Settings > Accounts, and enter your exact cash on hand to reconcile.',
  },
];

export const getScreenQuickPrompts = (ctx?: string, type?: string) => {
  if (type === 'auth') {
    return [
      'My verification code did not arrive',
      'I forgot my 6-digit PIN',
      'How does phone verification work?',
      'How does CediSmart protect my data?',
      'Check for problems',
    ];
  }
  switch (ctx) {
    case 'budgets':
      return [
        'How much budget do I have left?',
        'How to set a monthly budget',
        'Where am I overspending this month?',
        'My spending looks wrong',
        'Check for problems',
        'Help Guides (Offline)',
      ];
    case 'transactions':
      return [
        'What was my biggest expense this week?',
        'Find a missing transaction',
        'How to edit or delete a transaction',
        'What are pending uploads?',
        'Check for problems',
        'Help Guides (Offline)',
      ];
    case 'settings':
      return [
        'How to setup MoMo Auto-Sync',
        'Reconcile my cash balance',
        'How to export my transactions',
        'Check for problems',
        'Help Guides (Offline)',
      ];
    case 'dashboard':
    default:
      return [
        'What is my current total balance?',
        'Where did I spend the most this week?',
        'Paste MoMo SMS to Auto-Log',
        'Record an expense',
        'How much can I spend today?',
        'Check for problems',
        'Help Guides (Offline)',
      ];
  }
};

// Welcome copy stays local to the chat UI and never assumes a user's financial status.
const WELCOME_QUESTIONS = {
  dashboard: [
    'What would you like to do with your money today?',
    'Want to review your balance across all your accounts?',
    'Wondering where most of your money went this week?',
    'Did you make any cash or Mobile Money transactions today?',
    'Want to see how your spending compares to last week?',
    'Ready to log an expense or paste a MoMo SMS?',
    'How is your financial plan holding up this month?',
    'Need a quick breakdown of your available funds?',
    'Want any tips to save on daily expenses?',
    'What can I help you make sense of today?',
  ],
  budgets: [
    'What would you like to plan for?',
    'How can I help with your budget today?',
    'Want to check how much budget you have left for food?',
    'Which spending goal shall we work on?',
    'Want to make a plan for the month ahead?',
    'Looking for categories where you might be overspending?',
    'Need help setting a daily spending target?',
    'Shall we review your progress toward your savings goal?',
    'How are your transport and utility budgets doing?',
    'Want to adjust your budget limits for the rest of the month?',
  ],
  transactions: [
    'What would you like to track today?',
    'Need a hand finding a specific transaction?',
    'Which expense shall we look at together?',
    'Want to see your biggest expense so far this month?',
    'Need help verifying a recent Mobile Money transfer?',
    'Have a receipt or SMS you would like to log?',
    'Looking for a transaction that seems out of place?',
    'Want a summary of your spending by category?',
    'What would you like to understand about your spending?',
    'Need to categorize any uncategorized transactions?',
  ],
  settings: [
    'What can I help you configure today?',
    'Need a hand linking or managing your MoMo accounts?',
    'Want to reconcile your physical cash wallet with your records?',
    'What would you like to fine-tune in your preferences?',
    'Need guidance setting up automated SMS tracking?',
    'Want to back up your data or check your sync status?',
    'Need help updating your profile or currency preferences?',
    'Curious about security, PIN protection, or biometric login?',
    'How can I make CediSmart easier for you?',
  ],
  auth: [
    'How can I help you get started?',
    'Need a hand signing in to your account?',
    'Did not receive your verification SMS or OTP code?',
    'Having trouble remembering your 6-digit PIN?',
    'What can I help with on your onboarding?',
    'Want to know how CediSmart protects your financial data?',
    'Need help recovering or verifying your Ghanaian phone number?',
    'Shall we get you settled in with CediSmart?',
  ],
};

const ACTION_TAG_REGEX = /\[ACTION:(GENERATE_MOMO_KEY|OPEN_SHORTCUTS|SYNC_OFFLINE_QUEUE|HEAL_APP|NAV_ADD_EXPENSE|NAV_BUDGETS|NAV_TRANSACTIONS|REPORT_PROBLEM|PROBLEM_RESOLVED)\]/g;

const extractActionsAndCleanText = (rawText: string): { cleanText: string; actions: ActionTag[] } => {
  const found = new Set<ActionTag>();
  let match: RegExpExecArray | null;
  const regex = new RegExp(ACTION_TAG_REGEX.source, 'g');
  while ((match = regex.exec(rawText)) !== null) {
    found.add(match[1] as ActionTag);
  }
  const cleanText = rawText.replace(ACTION_TAG_REGEX, '').trim();
  return { cleanText, actions: Array.from(found) };
};

const parseInlineStyles = (text: string) => {
  const parts = text.split(/(\*\*.*?\*\*|\*.*?\*)/g);
  return parts.map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <Text key={index} className="font-bold">
          {part.slice(2, -2)}
        </Text>
      );
    }
    if (part.startsWith('*') && part.endsWith('*')) {
      return (
        <Text key={index} className="italic">
          {part.slice(1, -1)}
        </Text>
      );
    }
    return part;
  });
};

const parseMarkdown = (text: string, color: string) => {
  const lines = text.split('\n');
  return lines.map((line, lineIndex) => {
    if (line.trim() === '') {
      return <View key={lineIndex} style={{ height: 6 }} />;
    }

    const headingMatch = line.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = headingMatch[2];
      const fontSize = level === 1 ? 22 : level === 2 ? 19 : 17;
      return (
        <Text
          key={lineIndex}

          style={{ color, fontSize, lineHeight: fontSize + 8, fontWeight: '600', marginTop: 12, marginBottom: 6 }}
        >
          {parseInlineStyles(content)}
        </Text>
      );
    }

    const listMatch = line.match(/^(\s*)([*\-•])\s+(.*)$/);
    if (listMatch) {
      const indent = listMatch[1].length * 10;
      const content = listMatch[3];
      return (
        <View key={lineIndex} className="flex-row items-start mb-1" style={{ marginLeft: indent + 6 }}>
          <Text  style={[chatStyles.messageText, { color }]} className="mr-2">•</Text>
          <Text  style={[chatStyles.messageText, { color }]} className="flex-1 font-body">
            {parseInlineStyles(content)}
          </Text>
        </View>
      );
    }

    const numListMatch = line.match(/^(\s*)(\d+)\.\s+(.*)$/);
    if (numListMatch) {
      const indent = numListMatch[1].length * 10;
      const index = numListMatch[2];
      const content = numListMatch[3];
      return (
        <View key={lineIndex} className="flex-row items-start mb-1" style={{ marginLeft: indent + 6 }}>
          <Text  style={[chatStyles.messageText, { color }]} className="mr-2 font-bold">{index}.</Text>
          <Text  style={[chatStyles.messageText, { color }]} className="flex-1 font-body">
            {parseInlineStyles(content)}
          </Text>
        </View>
      );
    }

    return (
      <Text
        key={lineIndex}

        style={[chatStyles.messageText, { color }]}
        className="font-body"
      >
        {parseInlineStyles(line)}
      </Text>
    );
  });
};

// Older saved messages store their creation time in the local message ID.
function messageTime(message: Message) {
  const stamp = /^(?:user|msg|ai)[_-](\d{13})$/.exec(message.id);
  return stamp ? new Date(Number(stamp[1])) : null;
}

function prepareMessage(message: Message): Message {
  if (message.role !== 'model' || message.transactionIds) return message;
  const { proposedTxs } = parseAssistantInteractivePayloads(message.content);
  return proposedTxs.length ? { ...message, transactionIds: proposedTxs.map(() => uuid.v4().toString()) } : message;
}

export const SupportModal: React.FC<SupportModalProps> = props => {
  return props.visible ? <VisibleSupport {...props} /> : null;
};

const VisibleSupport: React.FC<SupportModalProps> = props => {
  const owner = useAuthStore(state => state.user?.id);
  const [redirect] = useState(() => useMiniCall.getState().call);
  useEffect(() => {
    if (redirect) { props.onClose(); redirect.restore(); }
  }, [redirect]);
  if (redirect) return null;
  return <SupportConversation key={JSON.stringify([owner, props.phone, props.supportType])} {...props} />;
};

const SupportConversation: React.FC<SupportModalProps> = ({
  visible,
  onClose,
  phone = 'Anonymous',
  userName,
  supportType = 'general',
  screenContext = 'dashboard',
  navigation,
  startNewChatOnOpen = false,
}) => {
  const theme = useThemeStore((state) => state.theme);
  const isDark = theme === 'dark';
  const colors = palette(isDark);
  const [chartId, setChartId] = useState('');
  const [picker, setPicker] = useState(false);
  const [dictating, dictate] = useState(false);
  const [renaming, rename] = useState<{ id: string; title: string } | null>(null);
  const [selectedId, selectMessage] = useState('');
  const lastTap = useRef({id:'', at:0});
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const navProp = useNavigation<any>();
  const nav = navigation || navProp;
  const { user } = useAuthStore();
  const offlineQueue = useOfflineStore(state => queueFor(state, user?.id));

  // Clean and resolve user's actual first name (e.g. "Mr. Cliff" -> "Cliff")
  const rawDisplayName = userName || user?.full_name || '';
  const firstName = useMemo(() => {
    if (!rawDisplayName) return '';
    const titles = new Set(['mr', 'mr.', 'mrs', 'mrs.', 'ms', 'ms.', 'miss', 'dr', 'dr.', 'prof', 'prof.', 'rev', 'rev.', 'pastor']);
    const parts = rawDisplayName.trim().split(/\s+/).filter((p) => !titles.has(p.toLowerCase()));
    if (parts.length > 0) {
      return parts[0].charAt(0).toUpperCase() + parts[0].slice(1).toLowerCase();
    }
    return '';
  }, [userName, user?.full_name, rawDisplayName]);

  const mounted = useRef(true);
  const request = useRef<AbortController | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [chatAudioLevel, setChatAudioLevel] = useState(0);
  const [chatVoicePlaying, setChatVoicePlaying] = useState(false);
  const speech = useRef<AbortController | null>(null);
  const voiceOpen = useRef(false);
  const readAloud = useRef(false);
  const stopSpeech = useCallback(() => {
    if (!speech.current) return;
    speech.current.abort();
    speech.current = null;
    if (mounted.current) { setPlayingId(null); setChatAudioLevel(0); setChatVoicePlaying(false); }
    void voiceService.stop();
  }, []);
  useEffect(() => {
    mounted.current = true;
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') stopSpeech();
    });
    return () => {
      mounted.current = false;
      request.current?.abort();
      stopSpeech();
      sub.remove();
    };
  }, [stopSpeech]);

  const privacy = usePrivacy();
  const [localHidden, setLocalHidden] = useState(false);
  const hidden = user ? privacy.hidden : localHidden;
  const [quiet, setQuiet] = useState(false);
  const [quote, setQuote] = useState('');
  const [streamText, setStreamText] = useState('');
  const silentRef = useRef(false);
  silentRef.current = quiet || hidden;
  const display = (text: string) => privateText(text || '', hidden);
  const togglePrivacy = () => {
    stopSpeech();
    if (!hidden) dictate(false);
    if (user) privacy.toggle();
    else setLocalHidden(value => !value);
  };
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [isHistoryLoaded, setIsHistoryLoaded] = useState(false);
  const [showEscalate, setShowEscalate] = useState(false);
  const [escalatedTicket, setEscalatedTicket] = useState<{ number: number; url: string } | null>(null);
  const [ticketStatus, setTicketStatus] = useState<TicketStatusData | null>(null);
  const [isCheckingTicket, setIsCheckingTicket] = useState(false);
  const [isRunningDoctor, setIsRunningDoctor] = useState(false);
  const [showOfflineGuides, setShowOfflineGuides] = useState(false);
  const [showVoiceModal, setShowVoiceModal] = useState(false);
  const [showAllPrompts, setShowAllPrompts] = useState(false);
  const [compactHeader, setCompactHeader] = useState(false);
  const openVoice = () => {
    if (request.current || voiceOpen.current || !isHistoryLoaded || dictating || useMiniCall.getState().call) return;
    Keyboard.dismiss();
    stopSpeech();
    voiceOpen.current = true;
    setCompactHeader(false);
    setShowVoiceModal(true);
  };
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [attachmentsOnly, setAttachmentsOnly] = useState(false);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const isNearBottom = useRef(true);
  const lastMessage = messages[messages.length - 1];
  const latestTopic = lastMessage?.role === 'model' && lastMessage.id !== 'default_greeting'
    && !/\[(PROPOSED|AUTONOMOUS)_/.test(lastMessage.content)
    ? topicFor(messages[messages.length - 2]?.content || '') : null;
  const isWelcome = messages.every((message) => message.id === 'default_greeting');

  // Screenshot / Receipt Vision attachment state
  const [attachedImage, setAttachedImage] = useState<{
    uri: string;
    base64: string;
    mimeType: string;
    name?: string;
  } | null>(null);

  const textInputRef = useRef<TextInputInstance>(null);
  const scrollViewRef = useRef<ScrollViewInstance>(null);

  const owner = supportType === 'general' ? user?.id : undefined;
  const loadedKey = useRef('');
  const previousPhoneKey = `cedismart_chat_sessions_${phone.replace(/[^\d+]/g, '') || 'anonymous'}_${supportType}`;
  const sessionsStorageKey = owner ? 'cedismart_chat_sessions_v2_' + owner : previousPhoneKey;
  const cloud = useQuery({
    queryKey: ['cloud-chats', owner],
    enabled: !!owner && visible, staleTime: 0, gcTime: 0, retry: 1,
    queryFn: ({signal}) => getChats(owner!,signal),
  });
  const legacyStorageKey = `cedismart_chat_history_${phone.replace(/[^\d+]/g, '') || 'anonymous'}_${supportType}`;

  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>('');
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [welcomeMoment, setWelcomeMoment] = useState(() => ({
    hour: new Date().getHours(),
    variation: Math.floor(Math.random() * 20),
  }));

  // Fetch accounts & categories for intelligent ledger action execution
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

  // Tri-Lingual & Autonomous CFO Controls
  const [language, setLanguage] = useState<'en' | 'pidgin' | 'twi'>('en');
  const [voicePersona, setVoicePersona] = useState<VoicePersona>('akosua');
  const personaKey = 'cedismart_voice_persona_' + (owner || 'guest');
  const chosePersona = useRef(false);
  const pilotKey = `cedismart_ai_autopilot_${user?.id || 'guest'}`;
  const [autoPilot, setAutoPilot] = useState<boolean>(false);
  const [deepAudit, setDeepAudit] = useState<boolean>(false);
  const [autoSpeak, setAutoSpeak] = useState<boolean>(false);
  readAloud.current = autoSpeak;

  // Proposed & Autonomous Action Card States
  const [cardActionStates, setCardActionStates] = useState<Record<string, 'idle' | 'saving' | 'saved' | 'undone'>>({});

  useEffect(() => {
    const loadAiPreferences = async () => {
      try {
        const [savedLang, savedAutoPilot, savedDeepAudit, savedAutoSpeak, savedVoicePersona] = await Promise.all([
          AsyncStorage.getItem('cedismart_ai_language'),
          AsyncStorage.getItem(pilotKey),
          AsyncStorage.getItem('cedismart_ai_deep_audit'),
          AsyncStorage.getItem('cedismart_ai_autospeak'),
          AsyncStorage.getItem(personaKey).then(value => value ?? AsyncStorage.getItem('cedismart_voice_persona')),
        ]);
        if (savedLang === 'en' || savedLang === 'pidgin' || savedLang === 'twi') {
          setLanguage(savedLang);
        }
        if (isAssistant(savedVoicePersona) && !chosePersona.current) setVoicePersona(savedVoicePersona);
        if (savedAutoPilot !== null) setAutoPilot(!!user && supportType !== 'auth' && savedAutoPilot === 'true');
        if (savedDeepAudit !== null) setDeepAudit(savedDeepAudit === 'true');
        if (savedAutoSpeak !== null) setAutoSpeak(savedAutoSpeak === 'true');
      } catch {}
    };
    if (visible) {
      loadAiPreferences();
    }
  }, [visible]);

  const handleSetLanguage = (lang: 'en' | 'pidgin' | 'twi') => {
    setLanguage(lang);
    AsyncStorage.setItem('cedismart_ai_language', lang).catch(() => {});
    Haptics.selectionAsync().catch(() => {});
  };

  const handleToggleAutoPilot = (val: boolean) => {
    if (val && (!user || supportType === 'auth')) {
      Alert.alert('Sign in first', 'Auto-Pilot is available after signing in.');
      return;
    }
    setAutoPilot(val);
    AsyncStorage.setItem(pilotKey, String(val)).catch(() => {});
    Haptics.selectionAsync().catch(() => {});
  };

  const handleToggleDeepAudit = (val: boolean) => {
    setDeepAudit(val);
    AsyncStorage.setItem('cedismart_ai_deep_audit', String(val)).catch(() => {});
    Haptics.selectionAsync().catch(() => {});
  };

  const handleToggleAutoSpeak = (val: boolean) => {
    if (!val) stopSpeech();
    setAutoSpeak(val);
    AsyncStorage.setItem('cedismart_ai_autospeak', String(val)).catch(() => {});
    Haptics.selectionAsync().catch(() => {});
  };

  // Refresh on opening or switching chats, never on typing or other UI updates.
  useEffect(() => {
    if (!visible || !activeSessionId) return;
    setShowAllPrompts(false);
    setWelcomeMoment((previous) => ({
      hour: new Date().getHours(),
      variation: previous.variation + 1 + Math.floor(Math.random() * 3),
    }));
  }, [visible, activeSessionId]);

  const hour = welcomeMoment.hour;
  const timeGreeting = hour >= 4 && hour < 12
    ? 'Good morning'
    : hour >= 12 && hour < 17
      ? 'Good afternoon'
      : 'Good evening';
  const welcomeGreeting = firstName ? `${timeGreeting}, ${firstName}` : timeGreeting;
  const welcomeQuestions = WELCOME_QUESTIONS[supportType === 'auth' ? 'auth' : screenContext];
  const welcomeQuestion = welcomeQuestions[welcomeMoment.variation % welcomeQuestions.length];
  const quickPrompts = getScreenQuickPrompts(screenContext, supportType);

  const historySessions = useMemo(() => {
    const query = historySearch.trim().toLowerCase();
    return sessions
      .filter((session) => (session.messages || []).some((message) => message.role === 'user'))
      .filter((session) => !query || (session.title || 'Conversation').toLowerCase().includes(query))
      .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt);
  }, [sessions, historySearch]);

  const defaultGreeting: Message = {
    id: 'default_greeting',
    role: 'model',
    content:
      supportType === 'auth'
        ? (firstName
            ? `Hello ${firstName}! I am your CediSmart Onboarding Assistant. How can I help you with your account, SMS code, or login PIN today?`
            : "Hello! I am your CediSmart Onboarding Assistant. How can I help you with your account, SMS code, or login PIN today?")
        : (firstName
            ? `Hello ${firstName}! I am your CediSmart Assistant. How can I help you with your accounts, budgets, or Mobile Money today?`
            : "Hello! I am your CediSmart Assistant. How can I help you with your accounts, budgets, or Mobile Money today?"),
    actions: [],
    status: 'sent',
  };

  const buildClientDiagnostics = async () => {
    let hasSyncToken = false;
    try {
      const tok = await SecureStore.getItemAsync('access_token');
      hasSyncToken = !!tok;
    } catch {}
    const appVer = Constants.expoConfig?.version || '2.0.0';
    return {
      os: Platform.OS,
      os_version: String(Platform.Version),
      app_version: appVer,
      offline_queue_count: offlineQueue.length,
      has_momo_sync_token: hasSyncToken,
    };
  };

  // Load chat sessions when modal becomes visible or profile changes
  useEffect(() => {
    let cancelled = false;
    const loadSessions = async () => {
      loadedKey.current = '';
      cloudApplied.current = null;
      choseThread.current = false;
      try {
        let savedSessions: ChatSession[] = [];
        const samePhone = phone !== 'Anonymous' && !!user?.phone && phone === user.phone;
        const storedSessions = await AsyncStorage.getItem(sessionsStorageKey)
          ?? (owner && samePhone ? await AsyncStorage.getItem(previousPhoneKey) : null);
        if (storedSessions) {
          try {
            const parsed = JSON.parse(storedSessions) as ChatSession[];
            if (Array.isArray(parsed)) {
              // Only keep past sessions that had actual user interactions
              savedSessions = parsed.filter((s) => (s.messages || []).some((m) => m.role === 'user'));
            }
          } catch {}
        }

        // Migrate from legacy single-session storage if present
        if (!storedSessions && (!owner || samePhone)) {
          try {
            const legacyStored = await AsyncStorage.getItem(legacyStorageKey);
            if (legacyStored) {
              const legacyMsgs = JSON.parse(legacyStored) as Message[];
              if (legacyMsgs && legacyMsgs.some((m) => m.role === 'user')) {
                const firstUserMsg = legacyMsgs.find((m) => m.role === 'user');
                const migratedSession: ChatSession = {
                  id: `sess_${Date.now() - 1000}`,
                  title: firstUserMsg
                    ? firstUserMsg.content.slice(0, 32) + (firstUserMsg.content.length > 32 ? '...' : '')
                    : 'Previous Conversation',
                  createdAt: Date.now() - 1000,
                  updatedAt: Date.now() - 1000,
                  messages: legacyMsgs,
                };
                savedSessions = [migratedSession];
                await AsyncStorage.setItem(sessionsStorageKey, JSON.stringify([migratedSession]));
                await AsyncStorage.removeItem(legacyStorageKey);
              }
            }
          } catch {}
        }

        if (cancelled || !mounted.current) return;
        loadedKey.current = sessionsStorageKey;
        savedSessions = restoreSessions(savedSessions).map(session => ({
          ...session, messages: session.messages.map(prepareMessage),
        }));
        // Reading an old conversation or switching threads is not a new turn.
        for (const item of savedSessions) {
          uploaded.current.set(item.id, JSON.stringify(transcript(item.messages)));
        }
        const saved = savedSessions.flatMap(session => session.messages.flatMap(m => m.savedCards || []));
        setCardActionStates(Object.fromEntries(saved.map(key => [key, 'saved' as const])));
        const freshSession: ChatSession = {
          id: `sess_${Date.now()}`,
          title: 'New Conversation',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          messages: [defaultGreeting],
        };

        const resume = !startNewChatOnOpen && supportType !== 'auth' && savedSessions.length > 0;
        const current = resume ? savedSessions[0] : freshSession;
        setSessions(resume ? savedSessions : [freshSession, ...savedSessions]);
        setActiveSessionId(current.id);
        setMessages(current.messages);
        setIsHistoryLoaded(true);
      } catch (err) {
        if (cancelled || !mounted.current) return;
        loadedKey.current = sessionsStorageKey;
        console.warn('[AI Support] Error loading sessions:', err);
        const fallbackSession: ChatSession = {
          id: `sess_${Date.now()}`,
          title: 'New Conversation',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          messages: [defaultGreeting],
        };
        setSessions([fallbackSession]);
        setActiveSessionId(fallbackSession.id);
        setMessages([defaultGreeting]);
        setIsHistoryLoaded(true);
      }
    };

    if (visible) {
      setIsHistoryLoaded(false);
      loadSessions();
    }
    return () => { cancelled = true; };
  }, [visible, phone, supportType, startNewChatOnOpen, sessionsStorageKey]);

  const cloudApplied = useRef<unknown>(null);
  const choseThread = useRef(false);
  const uploaded = useRef(new Map<string,string>());
  const [syncFailed, setSyncFailed] = useState(false);
  const pushEdit = (id: string, edit: Parameters<typeof syncChats>[2]) => {
    if (!owner || loadedKey.current !== sessionsStorageKey) return;
    void syncChats(owner,id,edit).then(() => {
      if (mounted.current) setSyncFailed(false);
    }).catch(() => { if (mounted.current) setSyncFailed(true); });
  };

  // Local history renders first. Import later updates only between turns.
  useEffect(() => {
    if (!visible || !owner || !isHistoryLoaded || loadedKey.current !== sessionsStorageKey ||
        !Array.isArray(cloud.data) || cloud.data === cloudApplied.current || request.current || voiceOpen.current ||
        messages.some(m => m.status === 'sending')) return;
    const initial = !cloudApplied.current;
    cloudApplied.current = cloud.data;
    const combined = reconcile(sessions.map(s => s.id === activeSessionId ? { ...s, messages } : s), cloud.data);
    for (const thread of cloud.data) {
      uploaded.current.set(thread.id, JSON.stringify(transcript(thread.messages)));
    }
    if (initial) {
      const known = new Set(cloud.data.map(thread => thread.id));
      // Migrate only completed, signed-in history, oldest first. A server
      // tombstone is also a known chat, even after an offline device returns.
      for (const item of combined.slice().reverse()) {
        if (known.has(item.id)) continue;
        const lines = transcript(item.messages);
        if (lines.at(-1)?.role !== 'model' || !lines.some(m => m.role === 'user')) continue;
        uploaded.current.set(item.id, JSON.stringify(lines));
        pushEdit(item.id, { messages: lines, pinned: !!item.pinned });
      }
    }
    setSyncFailed(false);
    const active = combined.find(s => s.id === activeSessionId);
    const resume = active && (!initial || choseThread.current || active.messages.some(m => m.role === 'user') || startNewChatOnOpen || !!input)
      ? active : combined.find(s => s.messages.some(m => m.role === 'user')) || active;
    if (!resume) {
      const fresh = { id: 'sess_' + uuid.v4(), title: 'New Conversation', messages:[defaultGreeting], createdAt:Date.now(),updatedAt:Date.now() };
      setSessions([fresh]); setActiveSessionId(fresh.id); setMessages(fresh.messages);
      return;
    }
    setSessions(combined);
    setActiveSessionId(resume.id);
    setMessages(resume.messages);
  }, [cloud.data, visible, isHistoryLoaded, owner, messages, showVoiceModal]);

  useEffect(() => {
    if (!isHistoryLoaded || !owner || !activeSessionId || loadedKey.current !== sessionsStorageKey ||
        cloud.data?.some(t => t.id === activeSessionId && t.deleted)) return;
    const lines = transcript(messages);
    if (!lines.some(m => m.role === 'user') || lines.at(-1)?.role !== 'model') return;
    const fingerprint = JSON.stringify(lines);
    if (fingerprint === uploaded.current.get(activeSessionId)) return;
    uploaded.current.set(activeSessionId, fingerprint);
    pushEdit(activeSessionId,{ messages: lines });
  }, [messages, activeSessionId, isHistoryLoaded, owner]);

  // Save active session & messages
  useEffect(() => {
    if (!isHistoryLoaded || !activeSessionId || messages.length === 0) return;
    setSessions((prevSessions) => {
      const updated = prevSessions.map((s) => {
        if (s.id !== activeSessionId || s.messages === messages) return s;
        const firstUserMsg = messages.find((m) => m.role === 'user');
        const title =
          s.title === 'New Conversation' && firstUserMsg
            ? firstUserMsg.content.slice(0, 32) + (firstUserMsg.content.length > 32 ? '...' : '')
            : s.title;
        return {
          ...s,
          title,
          updatedAt: Date.now(),
          messages,
        };
      });

      return updated;
    });
  }, [messages, isHistoryLoaded, activeSessionId]);

  useEffect(() => {
    if (!isHistoryLoaded || loadedKey.current !== sessionsStorageKey) return;
    const persistable = sessions
        .filter((s) => (s.messages || []).some((m) => m.role === 'user'))
        .map((s) => ({
          ...s,
          messages: s.messages.map(({ image_base64, ...rest }) => rest),
        }));
    AsyncStorage.setItem(sessionsStorageKey, JSON.stringify(persistable)).catch(() => {});
  }, [sessions, sessionsStorageKey, isHistoryLoaded]);

  useEffect(() => {
    isNearBottom.current = true;
    setShowScrollToBottom(false);
    setQuote('');
    setShowAttachMenu(false);
  }, [activeSessionId, visible]);

  useEffect(() => {
    if (!copiedMessageId) return;
    const timeout = setTimeout(() => setCopiedMessageId(null), 2000);
    return () => clearTimeout(timeout);
  }, [copiedMessageId]);

  const scrollToLatest = () => {
    isNearBottom.current = true;
    setShowScrollToBottom(false);
    scrollViewRef.current?.scrollToEnd({ animated: true });
  };

  const replyTo = (message: Message) => {
    if (request.current || dictating) return;
    setQuote((message.role === 'model' ? voiceText(message.content) : message.content).slice(0, 600));
    Haptics.selectionAsync().catch(() => {});
    textInputRef.current?.focus();
  };

  const selected = messages.find(m => m.id === selectedId);
  const handleMessagePress = (msg:Message) => {
    Keyboard.dismiss();
    lastTap.current = {id:'',at:0};
    selectMessage(msg.id);
    Haptics.selectionAsync().catch(() => {});
  };
  const reactTo = (msg:Message, emoji:string) => {
    selectMessage('');
    setMessages(prev => prev.map(m => m.id === msg.id
      ? {...m, reaction: emoji && m.reaction !== emoji ? emoji : undefined} : m));
    Haptics.selectionAsync().catch(() => {});
  };
  const tapBubble = (msg:Message) => {
    const at = Date.now();
    if (lastTap.current.id === msg.id && at - lastTap.current.at < 310) {
      reactTo(msg,'❤️');
      lastTap.current = {id:'',at:0};
    } else lastTap.current = {id:msg.id,at};
  };

  const handleSelectSession = (session: ChatSession) => {
    setQuote('');
    choseThread.current = true;
    isNearBottom.current = true;
    setShowScrollToBottom(false);
    stopSpeech();
    setInput('');
    setActiveSessionId(session.id);
    setMessages(session.messages && session.messages.length > 0 ? session.messages : [defaultGreeting]);
    setShowHistoryModal(false);
    setAttachedImage(null);
    setShowEscalate(false);
    setEscalatedTicket(null);
    Haptics.selectionAsync().catch(() => {});
  };

  const handleNewChat = () => {
    if (!isHistoryLoaded || request.current) return;
    setQuote('');
    stopSpeech();
    setInput('');
    choseThread.current = true;
    const newSession: ChatSession = {
      id: `sess_${Date.now()}`,
      title: 'New Conversation',
      createdAt: Date.now(),
      updatedAt: Date.now(),
      messages: [defaultGreeting],
    };
    setSessions((prev) => [newSession, ...prev]);
    setActiveSessionId(newSession.id);
    setMessages([defaultGreeting]);
    setShowHistoryModal(false);
    setAttachedImage(null);
    setShowEscalate(false);
    setEscalatedTicket(null);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  };

  const handleDeleteSession = (sessionId: string) => {
    Alert.alert(
      'Delete Conversation',
      'Delete this conversation on all synced devices? This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            pushEdit(sessionId,{ deleted:true });
            setSessions((prev) => {
              const filtered = prev.filter((s) => s.id !== sessionId);
              const remaining =
                filtered.length > 0
                  ? filtered
                  : [
                      {
                        id: `sess_${Date.now()}`,
                        title: 'New Conversation',
                        createdAt: Date.now(),
                        updatedAt: Date.now(),
                        messages: [defaultGreeting],
                      },
                    ];
              if (activeSessionId === sessionId) {
                stopSpeech();
                setInput('');
                setAttachedImage(null);
                setShowEscalate(false);
                setEscalatedTicket(null);
                setActiveSessionId(remaining[0].id);
                setMessages(remaining[0].messages);
              }
              const lightweight = remaining.map((s) => ({
                ...s,
                messages: s.messages.map(({ image_base64, ...rest }) => rest),
              }));
              AsyncStorage.setItem(sessionsStorageKey, JSON.stringify(lightweight)).catch(() => {});
              return remaining;
            });
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
          },
        },
      ]
    );
  };

  // Attachment Handlers for ChatGPT-style '+' Menu
  const handleLaunchCamera = async () => {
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
      if (!res.canceled && res.assets[0]?.base64) {
        setAttachedImage({
          uri: res.assets[0].uri,
          base64: res.assets[0].base64,
          mimeType: res.assets[0].mimeType || 'image/jpeg',
        });
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
    } catch (e) {
      console.warn('[AI Support] Camera error:', e);
    }
  };

  const handlePickPhotos = async () => {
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
      if (!res.canceled && res.assets[0]?.base64) {
        setAttachedImage({
          uri: res.assets[0].uri,
          base64: res.assets[0].base64,
          mimeType: res.assets[0].mimeType || 'image/jpeg',
        });
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
    } catch (e) {
      console.warn('[AI Support] Photo library error:', e);
    }
  };

  const handlePickDocument = async () => {
    setShowAttachMenu(false);
    Haptics.selectionAsync().catch(() => {});
    try {
      const res = await DocumentPicker.getDocumentAsync({
        copyToCacheDirectory: true,
        multiple: false,
        type: ['image/*', 'application/pdf', 'text/plain'],
      });
      if (!res.canceled && res.assets && res.assets[0]) {
        const asset = res.assets[0];
        const b64 = await FileSystem.readAsStringAsync(asset.uri, {
          encoding: FileSystem.EncodingType.Base64,
        });
        setAttachedImage({
          uri: asset.uri,
          base64: b64,
          mimeType: asset.mimeType || 'application/octet-stream',
          name: asset.name,
        });
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      }
    } catch (e) {
      console.warn('[AI Support] Document picker error:', e);
    }
  };

  // Check for Problems Routine (Plain-Language Outcomes)
  const runSelfHealDoctor = async () => {
    if (isRunningDoctor) return;
    setIsRunningDoctor(true);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});

    try {
      // 1. Refetch and synchronize data
      const refreshResults = await Promise.allSettled([
        queryClient.invalidateQueries({ queryKey: ['accounts'] }),
        queryClient.invalidateQueries({ queryKey: ['transactions'] }),
        queryClient.invalidateQueries({ queryKey: ['budgets'] }),
        queryClient.invalidateQueries({ queryKey: ['support-insights'] }),
        queryClient.invalidateQueries({ queryKey: ['categories'] }),
        queryClient.invalidateQueries({ queryKey: ['reports'] }),
      ]);
      const anyRefreshSuccess = refreshResults.some((r) => r.status === 'fulfilled');

      // 2. Reuse the same idempotent, profile-pinned queue synchronizer.
      let queueReport = '• No transactions are waiting to upload.';
      const ownerId = user?.id;
      if (ownerId && offlineQueue.length > 0) {
        try {
          await syncOwnerQueue(ownerId, queryClient);
          if (useAuthStore.getState().user?.id !== ownerId) return;
          const remaining = queueFor(useOfflineStore.getState(), ownerId);
          queueReport = remaining.length ? `• ${remaining.length} pending transaction(s) are retained for retry in Settings.` :
            '• Pending transactions synced successfully.';
        } catch {
          queueReport = '• Pending transactions are retained. Check the Offline Queue in Settings.';
        }
      }
      if (ownerId !== useAuthStore.getState().user?.id) return;

      const reportContent = anyRefreshSuccess
        ? `✅ **Check complete**\n\n• Your transactions and balances have been refreshed.\n${queueReport}\n\n**Did this solve your problem?**`
        : `⚠️ **Couldn't refresh your transactions**\n\nPlease check your internet connection and try again.\n\n${queueReport}\n\n**Did this solve your problem?**`;

      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      setMessages((prev) => [
        ...prev,
        {
          id: `diag_${Date.now()}`,
          role: 'model',
          content: reportContent,
          actions: anyRefreshSuccess ? ['PROBLEM_RESOLVED', 'REPORT_PROBLEM'] : ['HEAL_APP', 'REPORT_PROBLEM'],
          status: 'sent',
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `diag_err_${Date.now()}`,
          role: 'model',
          content: '⚠️ **Check unavailable**\n\nCould not complete the system check right now. Please check your network and try again.',
          actions: ['HEAL_APP', 'REPORT_PROBLEM'],
          status: 'sent',
        },
      ]);
    } finally {
      setIsRunningDoctor(false);
    }
  };

  // Execute 1-Tap Action Cards & Navigation Shortcuts
  const handleActionCardPress = async (action: ActionTag) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    if (action === 'PROBLEM_RESOLVED') {
      setMessages((prev) => [
        ...prev,
        {
          id: `resolved_${Date.now()}`,
          role: 'model',
          content: 'Glad to hear that solved your issue! Please let us know whenever you need help with CediSmart.',
          status: 'sent',
        },
      ]);
      return;
    }

    if (action === 'HEAL_APP') {
      await runSelfHealDoctor();
      return;
    }

    if (action === 'NAV_ADD_EXPENSE') {
      onClose();
      try {
        nav.navigate('AddTransaction');
      } catch {}
      return;
    }

    if (action === 'NAV_BUDGETS') {
      onClose();
      try {
        nav.navigate('MainTabs', { screen: 'BudgetsTab' });
      } catch {
        try {
          nav.navigate('BudgetsTab');
        } catch {}
      }
      return;
    }

    if (action === 'NAV_TRANSACTIONS') {
      void Promise.allSettled([
        queryClient.invalidateQueries({ queryKey: ['accounts'], refetchType: 'all' }),
        queryClient.invalidateQueries({ queryKey: ['transactions'], refetchType: 'all' }),
        queryClient.invalidateQueries({ queryKey: ['budgets'], refetchType: 'all' }),
        queryClient.invalidateQueries({ queryKey: ['support-insights'] }),
        queryClient.refetchQueries({ queryKey: ['accounts'], type: 'all' }),
        queryClient.refetchQueries({ queryKey: ['transactions'], type: 'all' }),
        queryClient.refetchQueries({ queryKey: ['transactions', 'summary'], type: 'all' }),
        queryClient.refetchQueries({ queryKey: ['budgets'], type: 'all' }),
      ]);
      onClose();
      try {
        nav.navigate('MainTabs', { screen: 'DashboardTab' });
      } catch {
        try {
          nav.navigate('DashboardTab');
        } catch {}
      }
      return;
    }

    if (action === 'REPORT_PROBLEM') {
      setShowEscalate(true);
      return;
    }

    if (action === 'OPEN_SHORTCUTS') {
      Linking.openURL('shortcuts://').catch(() => {
        Alert.alert(
          'Shortcuts App',
          'Could not open Apple Shortcuts automatically. Please open the built-in Shortcuts app from your Home Screen.'
        );
      });
      return;
    }

    if (action === 'SYNC_OFFLINE_QUEUE') {
      if (offlineQueue.length === 0) {
        Alert.alert('All Synced!', 'Your offline transaction queue is already empty and up to date.');
        return;
      }
      await runSelfHealDoctor();
      return;
    }

    if (action === 'GENERATE_MOMO_KEY') {
      const webhookUrl = 'https://api.cedismart.com/api/v1/transactions/sms-webhook';
      if (Platform.OS === 'android') {
        if (supportType === 'auth') {
          Alert.alert('Sign in first', 'After signing in, open Settings → SMS Auto-Sync.');
          return;
        }
        onClose();
        nav.navigate('Accounts', { openSmsSync: true });
      } else {
        Alert.alert(
          '🍎 iOS MoMo Auto-Sync Helper',
          'Copy your Webhook URL or Bearer Auth Key for Apple Shortcuts:',
          [
            {
              text: '🔗 Copy Webhook URL',
              onPress: () => {
                Clipboard.setString(webhookUrl);
                Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
                Alert.alert('Copied!', 'Webhook URL copied to clipboard.');
              },
            },
            {
              text: '🔑 Copy Bearer Auth Key',
              onPress: async () => {
                const token = await SecureStore.getItemAsync('access_token');
                if (token) {
                  Clipboard.setString(`Bearer ${token}`);
                  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
                  Alert.alert('Copied!', 'Your Bearer <token> header value has been copied to your clipboard.');
                } else {
                  Alert.alert('Sign In Required', 'Please log in first so we can generate your secure Auth Key.');
                }
              },
            },
            {
              text: '📲 Open Shortcuts App',
              onPress: () => {
                Linking.openURL('shortcuts://').catch(() => {});
              },
            },
            { text: 'Close', style: 'cancel' },
          ]
        );
      }
    }
  };

  // Check Live GitHub Ticket & Autonomous ChatGPT PR Status
  const checkLiveTicketStatus = async (issueNum?: number) => {
    const targetIssue = issueNum || escalatedTicket?.number;
    if (!targetIssue || targetIssue <= 0) return;
    setIsCheckingTicket(true);
    try {
      const res = await apiClient.get<TicketStatusData>(`/support/ticket-status/${targetIssue}`);
      setTicketStatus(res.data);
      Haptics.selectionAsync().catch(() => {});
    } catch (err) {
      console.warn('[AI Support] Failed to fetch ticket status:', err);
    } finally {
      setIsCheckingTicket(false);
    }
  };

  // Explicit playback is independent of the automatic voice reply preference.
  const speakText = async (textToSpeak: string, id?: string, manual = false) => {
    if (!mounted.current || silentRef.current || (!manual && !readAloud.current) || voiceOpen.current ||
        !textToSpeak.trim() || AppState.currentState !== 'active') return;
    stopSpeech();
    const controller = new AbortController();
    speech.current = controller;
    setPlayingId(id || null);
    const finish = (failed: boolean) => {
      if (speech.current !== controller || !mounted.current) return;
      speech.current = null;
      setPlayingId(null);
      setChatAudioLevel(0);
      setChatVoicePlaying(false);
      if (failed && manual) Alert.alert('Audio unavailable', 'Please try again in a moment.');
    };
    try {
      const res = await apiClient.post('/support/voice/synthesize', {
        text: textToSpeak.slice(0, 1000),
        voice_name: 'Kore',
        voice_persona: voicePersona,
      }, { timeout: VOICE_SYNTHESIS_TIMEOUT_MS, signal: controller.signal });
      if (controller.signal.aborted) return;
      if (!res.data?.audio_base64) return finish(true);
      await voiceService.speakNeural(res.data.audio_base64, () => {
        if (speech.current === controller && mounted.current) setChatVoicePlaying(true);
      }, () => finish(false), () => finish(true), { onAudioLevel: value => {
        if (speech.current === controller && mounted.current) setChatAudioLevel(value);
      } });
    } catch {
      finish(true);
    }
  };

  // Single and batch actions use the same persistent per-card client ID.
  const savingCards = useRef(new Set<string>());
  const confirmCards = async (msg: Message, txs: ProposedTx[], only?: number) => {
    const pending = txs.map((tx, index) => ({
      tx, index, key: txs.length === 1 ? msg.id : `${msg.id}_tx_${index}`,
    })).filter(({ key, index }) => (only === undefined || only === index) &&
      !msg.savedCards?.includes(key) && cardActionStates[key] !== 'saved' && !savingCards.current.has(key));
    if (!pending.length || !user || supportType === 'auth') return;
    const mark = (key: string, value: 'saving' | 'saved' | 'idle') =>
      setCardActionStates(prev => ({ ...prev, [key]: value }));
    for (const { key } of pending) {
      savingCards.current.add(key);
      mark(key, 'saving');
    }
    const saved = new Set<string>();
    let unresolved = false;
    try {
      const wallets = msg.voiceRecovery ? [] : accounts || (await profileGet(user?.id, '/accounts/')).data;
      const options = msg.voiceRecovery ? [] : categories || (await profileGet(user?.id, '/categories/')).data;
      for (const { tx, key, index } of pending) {
        if (!mounted.current || useAuthStore.getState().user?.id !== user.id) break;
        const clientId = msg.transactionIds?.[index];
        if (msg.voiceRecovery) {
          // Freeze the original wallet, category, date, amount and reference. A
          // recovery card is not an editable new transaction.
          const original = msg.voiceRecovery;
          if (index !== 0 || original.client_id !== clientId) { unresolved = true; continue; }
          const status = await tryVoiceSave(original,
            data => profilePost(user.id, '/transactions/', data),
            async id => (await profileGet(user.id, '/transactions/', { params: { client_id: id, per_page: 1 } })).data?.data,
            () => mounted.current && useAuthStore.getState().user?.id === user.id);
          if (status !== 'saved') throw new Error('Save not confirmed');
        } else {
          const match = resolveProposal(tx, wallets, options);
          if (!match || !clientId) { unresolved = true; continue; }
          try {
            await profilePost(user?.id, '/transactions/', {
              ...match, amount: Number(tx.amount), client_id: clientId,
              description: tx.description || tx.category_name,
              transaction_date: tx.transaction_date || new Date().toISOString().split('T')[0],
              notes: 'Confirmed via AI Support',
            });
          } catch (error: any) {
            if (error?.response?.data?.error?.code !== 'DUPLICATE_CLIENT_ID') throw error;
          }
        }
        saved.add(key);
        mark(key, 'saved');
        setMessages(prev => prev.map(m => m.id === msg.id
          ? { ...m, savedCards: [...(m.savedCards || []), key] } : m));
      }
      if (unresolved) Alert.alert('Review transaction', 'Choose the exact wallet and category for the remaining items using the transaction form.');
      else if (autoSpeak && saved.size) void speakText(`Saved ${saved.size} transaction${saved.size === 1 ? '' : 's'}.`);
    } catch {
      if (mounted.current) Alert.alert('Save interrupted', 'Review your ledger. You can retry the remaining items.');
    } finally {
      for (const { key } of pending) {
        savingCards.current.delete(key);
        if (!saved.has(key)) mark(key, 'idle');
      }
      if (saved.size) for (const name of ['accounts', 'transactions', 'budgets', 'reports', 'dashboard', 'support-insights']) {
        void queryClient.invalidateQueries({ queryKey: [name] });
      }
    }
  };

  // Undo Autonomous Auto-Pilot Mutation
  const handleUndoAutonomousTransaction = async (msgId: string, txId: string) => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    try {
      await profileDelete(user?.id, `/transactions/${txId}`);
      void Promise.allSettled([
        queryClient.invalidateQueries({ queryKey: ['accounts'] }),
        queryClient.invalidateQueries({ queryKey: ['transactions'] }),
        queryClient.invalidateQueries({ queryKey: ['budgets'] }),
        queryClient.invalidateQueries({ queryKey: ['support-insights'] }),
        queryClient.invalidateQueries({ queryKey: ['reports'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      ]);
      setCardActionStates((prev) => ({ ...prev, [msgId]: 'undone' }));
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      if (autoSpeak) {
        speakText('Transaction undone and removed from your ledger.').catch(() => {});
      }
    } catch (err) {
      console.warn('[AI Support] Error undoing transaction:', err);
      Alert.alert('Error', 'Could not undo this transaction.');
    }
  };

  // Confirm Proposed Budget Limit
  const handleConfirmProposedBudget = async (msgId: string, budget: ProposedBudget) => {
    setCardActionStates((prev) => ({ ...prev, [msgId]: 'saving' }));
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    try {
      let catList = categories;
      if (!catList || catList.length === 0) {
        const res = await profileGet(user?.id, '/categories/');
        catList = res.data;
      }
      const targetCat = (catList || []).find((c: any) =>
        c.category_type === 'expense' &&
        budget.category_name &&
        (c.name.toLowerCase().includes(budget.category_name.toLowerCase()) || budget.category_name.toLowerCase().includes(c.name.toLowerCase()))
      );
      if (!targetCat) {
        Alert.alert('Category Not Found', `Could not find category "${budget.category_name}". Please create it first in Budgets.`);
        setCardActionStates((prev) => ({ ...prev, [msgId]: 'idle' }));
        return;
      }
      const now = new Date();
      await profilePost(user?.id, '/budgets/', {
        category_id: targetCat.id,
        amount: Number(budget.monthly_limit),
        period_type: 'monthly',
        alert_at_percent: 80,
        budget_year: now.getFullYear(),
        budget_month: now.getMonth() + 1,
      });
      void Promise.allSettled([
        queryClient.invalidateQueries({ queryKey: ['budgets'] }),
        queryClient.invalidateQueries({ queryKey: ['support-insights'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      ]);
      setCardActionStates((prev) => ({ ...prev, [msgId]: 'saved' }));
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      if (autoSpeak) {
        speakText(`Budget limit of ${formatGHS(budget.monthly_limit)} set for ${targetCat.name}.`).catch(() => {});
      }
    } catch (err) {
      console.warn('[AI Support] Error saving budget:', err);
      Alert.alert('Error', 'Failed to update budget. Please try again.');
      setCardActionStates((prev) => ({ ...prev, [msgId]: 'idle' }));
    }
  };

  const handleEditInForm = (tx: ProposedTx, clientId?: string) => {
    onClose();
    if (nav?.navigate) {
      nav.navigate('AddTransaction', {
        proposalClientId: clientId,
        initialWalletName: tx.wallet_name,
        initialDate: tx.transaction_date,
        initialAmount: tx.amount ? String(tx.amount) : '',
        initialType: tx.transaction_type || 'expense',
        initialCategoryName: tx.category_name || '',
        initialDescription: tx.description || '',
      });
    }
  };

  // Retry failed user message
  const handleRetryMessage = (failedMsg: Message) => {
    if (request.current || dictating || !isHistoryLoaded) return;
    if ((failedMsg.imageUri || failedMsg.image_mime_type) && !failedMsg.image_base64) {
      setInput(failedMsg.content);
      Alert.alert('Reattach file', 'Add your attachment again before sending. Files are not saved in chat history.');
      return;
    }
    stopSpeech();
    request.current = new AbortController();
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    setMessages((prev) =>
      prev.map((m) => (m.id === failedMsg.id ? { ...m, status: 'sending' } : m))
    );
    const msgIdx = messages.findIndex((m) => m.id === failedMsg.id);
    const historyToSend = msgIdx >= 0 ? messages.slice(0, msgIdx + 1) : messages;
    chatMutation.mutate({
      signal: request.current.signal,
      chatHistory: historyToSend,
      imageBase64: failedMsg.image_base64,
      imageMimeType: failedMsg.image_mime_type,
      targetMessageId: failedMsg.id,
    });
  };

  // Chat Mutation
  const chatMutation = useMutation({
    mutationFn: async (payload: {
      signal: AbortSignal;
      chatHistory: Message[];
      imageBase64?: string;
      imageMimeType?: string;
      targetMessageId?: string;
    }) => {
      const diagnostics = await buildClientDiagnostics();
      const apiMessages = supportHistory(payload.chatHistory, payload.targetMessageId);
      if (payload.imageMimeType && apiMessages.length) {
        Object.assign(apiMessages[apiMessages.length - 1], { image_mime_type: payload.imageMimeType });
      }
      const responseText = await streamReply({
        messages: apiMessages,
        support_type: supportType,
        device_diagnostics: diagnostics,
        user_name: firstName || userName || user?.full_name || 'Friend',
        phone: phone,
        image_base64: payload.imageBase64,
        image_mime_type: payload.imageMimeType,
        language: language,
        voice_persona: voicePersona,
        auto_pilot: !!user && supportType !== 'auth' && autoPilot,
        deep_audit: deepAudit,
      }, payload.signal, text => {
        if (mounted.current && !payload.signal.aborted) setStreamText(text);
      });
      return { responseText, targetMessageId: payload.targetMessageId };
    },
    onSettled: (_, __, payload) => {
      if (request.current?.signal === payload.signal) {
        request.current = null;
        if (mounted.current) setStreamText('');
      }
    },
    onSuccess: ({ responseText, targetMessageId }, variables) => {
      if (!mounted.current || variables.signal.aborted) return;
      let workingText = responseText;
      let needsEscalation = false;

      if (workingText.includes('[ESCALATE_REQUIRED]')) {
        workingText = workingText.replace('[ESCALATE_REQUIRED]', '').trim();
        needsEscalation = true;
      }

      const { cleanText, actions } = extractActionsAndCleanText(workingText);

      // If the backend performed an Instant MoMo SMS Rescue or actions involve transactions, refresh all caches immediately!
      const isTxRescueOrAction =
        workingText.includes('[AUTONOMOUS_TRANSACTION:') ||
        cleanText.includes('Instant MoMo SMS Rescue') ||
        cleanText.includes('Already Synced:') ||
        cleanText.includes('Already Recorded') ||
        cleanText.toLowerCase().includes('successfully logged') ||
        cleanText.toLowerCase().includes('logged this transaction') ||
        (cleanText.toLowerCase().includes('ledger') && cleanText.toLowerCase().includes('logged')) ||
        actions.includes('NAV_TRANSACTIONS') ||
        actions.includes('NAV_ADD_EXPENSE');

      if (isTxRescueOrAction) {
        void Promise.allSettled([
          queryClient.invalidateQueries({ queryKey: ['accounts'], refetchType: 'all' }),
          queryClient.invalidateQueries({ queryKey: ['transactions'], refetchType: 'all' }),
          queryClient.invalidateQueries({ queryKey: ['budgets'], refetchType: 'all' }),
          queryClient.invalidateQueries({ queryKey: ['support-insights'] }),
          queryClient.refetchQueries({ queryKey: ['accounts'], type: 'all' }),
          queryClient.refetchQueries({ queryKey: ['transactions'], type: 'all' }),
          queryClient.refetchQueries({ queryKey: ['transactions', 'summary'], type: 'all' }),
          queryClient.refetchQueries({ queryKey: ['budgets'], type: 'all' }),
        ]);
      }

      const replyId = `msg_${Date.now()}`;
      setMessages((prev) => {
        const updated = prev.map((m) =>
          m.id === targetMessageId
            ? { ...m, status: 'sent' as const, assistantReaction: !m.imageUri && !m.quote ? assistantReaction(m.content, voicePersona) : undefined }
            : m
        );
        return [
          ...updated,
          prepareMessage({
            id: replyId,
            role: 'model',
            content: cleanText,
            actions: actions.length > 0 ? actions : undefined,
            status: 'sent',
          }),
        ];
      });
      if (needsEscalation && !escalatedTicket) {
        setShowEscalate(true);
      }

      if (autoSpeak && cleanText) {
        const spoken = voiceText(cleanText);
        if (spoken) {
          speakText(spoken, replyId).catch(() => {});
        }
      }
    },
    onError: (err: any, variables) => {
      if (!mounted.current || variables.signal.aborted) return;
      setMessages(prev => prev.map(m => m.id === variables.targetMessageId
        ? { ...m, status: 'failed' as const } : m));
    },
  });

  // Problem Reporting Escalation Mutation
  const escalateMutation = useMutation({
    mutationFn: async () => {
      const userQueries = messages.filter((m) => m.role === 'user');
      const primaryQuery =
        userQueries.length > 0 ? userQueries[userQueries.length - 1].content : 'General inquiry';

      const diagnostics = await buildClientDiagnostics();

      const response = await apiClient.post('/support/escalate', {
        phone: phone,
        user_query: primaryQuery,
        chat_history: messages.map((m) => ({ role: m.role, content: m.content })),
        device_diagnostics: diagnostics,
      });
      return response.data;
    },
    onSuccess: (data) => {
      setEscalatedTicket({
        number: data.issue_number,
        url: data.issue_url,
      });
      setShowEscalate(false);

      const refNumber = data.issue_number > 0 ? `#${data.issue_number}` : `#${(data.ticket_id || '').substring(0, 8)}`;
      const successMsg = `✅ **Problem Report Submitted**\n\nThank you! Your report has been delivered to CediSmart Support (Reference: ${refNumber}).\n\nOur team has received your message and diagnostics and will assist you.`;

      setMessages((prev) => [
        ...prev,
        {
          id: `esc_${Date.now()}`,
          role: 'model',
          content: successMsg,
          status: 'sent',
        },
      ]);
    },
    onError: (err: any) => {
      console.warn('[AI Support] Escalation error:', err);
      Alert.alert(
        'Submission Failed',
        'Could not submit your report right now. Please check your internet connection and try again.'
      );
    },
  });

  const cancelReply = () => {
    if (!request.current) return;
    request.current.abort();
    setStreamText('');
    setMessages(prev => prev.map(m => m.status === 'sending'
      ? { ...m, status: 'sent' as const, stopped: true } : m));
    void queryClient.invalidateQueries({ queryKey: ['transactions'] });
    void queryClient.invalidateQueries({ queryKey: ['accounts'] });
    void queryClient.invalidateQueries({ queryKey: ['support-insights'] });
  };

  const handleSend = () => {
    if ((!input.trim() && !attachedImage) || !isHistoryLoaded || request.current || chatMutation.isPending) return;
    stopSpeech();
    request.current = new AbortController();

    const textContent =
      input.trim() || 'Please analyze this attached screenshot / receipt and help me resolve or log it.';

    const newMsgId = `user_${Date.now()}`;
    const userMessage: Message = {
      id: newMsgId,
      role: 'user',
      content: textContent,
      quote: quote || undefined,
      imageUri: attachedImage?.uri,
      attachmentName: attachedImage?.name,
      image_base64: attachedImage?.base64,
      image_mime_type: attachedImage?.mimeType,
      status: 'sending',
    };
    const updatedMessages = [...messages, userMessage];

    const imgBase64 = attachedImage?.base64;
    const imgMime = attachedImage?.mimeType;

    isNearBottom.current = true;
    setShowScrollToBottom(false);
    setMessages(updatedMessages);
    setQuote('');
    setInput('');
    setAttachedImage(null);
    chatMutation.mutate({
      signal: request.current.signal,
      chatHistory: updatedMessages,
      imageBase64: imgBase64,
      imageMimeType: imgMime,
      targetMessageId: newMsgId,
    });
  };

  const handleQuickPrompt = async (promptText: string) => {
    if (dictating) return;
    Haptics.selectionAsync().catch(() => {});
    if (promptText === 'Paste MoMo SMS to Auto-Log') {
      const clip = await Clipboard.getString();
      if (clip && clip.trim().length > 0) {
        setInput(clip.trim());
        textInputRef.current?.focus();
      } else {
        Alert.alert('Paste MoMo SMS', 'Copy any MTN, Telecel, or AT Money SMS to your clipboard first, then tap here.');
      }
    } else if (promptText === 'Check for problems') {
      runSelfHealDoctor();
    } else if (promptText === 'Help Guides (Offline)') {
      setShowOfflineGuides(true);
    } else {
      setInput(promptText);
      textInputRef.current?.focus();
    }
  };

  const openHistory = useCallback(() => {
    if (request.current || dictating) return;
    Keyboard.dismiss();
    rename(null);
    setHistorySearch('');
    setShowHistoryModal(true);
  }, [dictating]);

  const handleSelectPersona = useCallback(async (p: VoicePersona, save = false) => {
    chosePersona.current = true;
    stopSpeech();
    setVoicePersona(p);
    Haptics.selectionAsync().catch(() => {});
    if (!save) return;
    try {
      await AsyncStorage.setItem(personaKey, p);
      Alert.alert('Default assistant', VOICE_PERSONAS[p].name + ' will answer next time on this device.');
    } catch { Alert.alert('Could not save the default assistant'); }
  }, [personaKey, stopSpeech]);
  // Keyboard auto-scroll listener for Android and iOS
  useEffect(() => {
    const showSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      () => {
        if (voiceOpen.current) return;
        setCompactHeader(true);
        setTimeout(() => {
          scrollViewRef.current?.scrollToEnd({ animated: true });
        }, 120);
      }
    );
    const hideSub = Keyboard.addListener('keyboardDidHide', () => setCompactHeader(false));
    return () => {
      hideSub.remove();
      showSub.remove();
    };
  }, []);

  const historySwipe = useMemo(() => PanResponder.create({
    // Claim deliberate, single-finger left swipes without getting captured by vertical scrolling.
    onMoveShouldSetPanResponderCapture: (_, gesture) =>
      !chatMutation.isPending &&
      gesture.numberActiveTouches === 1 &&
      gesture.dx < -18 &&
      Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.5,
    onPanResponderRelease: (_, gesture) => {
      const isHorizontal = Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.2;
      const isLeftSwipe = gesture.dx < -45 || (gesture.dx < -18 && gesture.vx < -0.3);
      if (!chatMutation.isPending && isHorizontal && isLeftSwipe) {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        openHistory();
      }
    },
    onPanResponderTerminationRequest: () => false,
  }), [chatMutation.isPending, openHistory]);

  const renderActionBadgeLabel = (action: ActionTag) => {
    switch (action) {
      case 'PROBLEM_RESOLVED':
        return { label: 'Yes, Problem Solved', icon: CheckCircle2 };
      case 'NAV_ADD_EXPENSE':
        return { label: 'Record an Expense', icon: Plus };
      case 'NAV_BUDGETS':
        return { label: 'Open Budgets', icon: PieChart };
      case 'NAV_TRANSACTIONS':
        return { label: 'View Transactions', icon: ArrowUpRight };
      case 'REPORT_PROBLEM':
        return { label: 'Report a Problem', icon: MessageSquare };
      case 'GENERATE_MOMO_KEY':
        return { label: 'Setup MoMo Auto-Sync', icon: Key };
      case 'OPEN_SHORTCUTS':
        return { label: 'Open Shortcuts App', icon: ExternalLink };
      case 'SYNC_OFFLINE_QUEUE':
        return { label: `Upload Pending (${offlineQueue.length})`, icon: RefreshCw };
      case 'HEAL_APP':
        return { label: 'Check for Problems', icon: Stethoscope };
    }
  };

  return (
    <>
    <Modal
      visible={visible && !showVoiceModal}
      animationType={Platform.OS === 'ios' ? 'none' : 'fade'}
      transparent={false}
      onRequestClose={() => selected ? selectMessage('') : picker ? setPicker(false) : dictating ? dictate(false) : onClose()}
    >
      <View style={[chatStyles.screen, { backgroundColor: colors.background }]}>
        <KeyboardAvoidingView
          behavior="padding"
          keyboardVerticalOffset={0}
          style={chatStyles.screen}
        >
          <View style={{paddingTop:insets.top+5, paddingHorizontal:20, paddingBottom:10, flexDirection:'row', justifyContent:'space-between',alignItems:'flex-start'}}>
            <TouchableOpacity onPress={openHistory} disabled={!isHistoryLoaded || chatMutation.isPending || dictating}
              style={{...circle(48,colors.surface), ...lift, marginTop:5}} accessibilityRole="button" accessibilityLabel="Open chat history">
              <AlignLeft size={23} color={colors.text}/>
            </TouchableOpacity>
            <AssistantButton colors={colors} persona={voicePersona} motion={!visible || showVoiceModal ? 'still' : chatVoicePlaying ? 'speaking' : chatMutation.isPending || speech.current ? 'thinking' : 'idle'} level={chatAudioLevel}
              size={compactHeader ? 42 : 84} onOpen={()=>{Keyboard.dismiss();setPicker(true)}} onSelect={handleSelectPersona}/>
            <TouchableOpacity onPress={openVoice} disabled={!isHistoryLoaded || chatMutation.isPending || dictating}
              style={{...circle(48,colors.surface), ...lift, marginTop:5,opacity:(chatMutation.isPending || dictating) ? 0.45 : 1}} accessibilityRole="button" accessibilityLabel="Call assistant">
              <Phone size={22} color={colors.text}/>
            </TouchableOpacity>
          </View>

          <View style={chatStyles.screen} {...historySwipe.panHandlers}>
            <ScrollView
              ref={scrollViewRef}
              style={chatStyles.screen}
              contentContainerStyle={[chatStyles.conversation, isWelcome && chatStyles.welcomeConversation]}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
              showsVerticalScrollIndicator={false}
              scrollEventThrottle={32}
              onScroll={({ nativeEvent }) => {
                const distance = nativeEvent.contentSize.height - nativeEvent.layoutMeasurement.height - nativeEvent.contentOffset.y;
                isNearBottom.current = distance < 100;
                setShowScrollToBottom(distance >= 100);
              }}
              onLayout={() => {
                if (isNearBottom.current && !isWelcome) scrollViewRef.current?.scrollToEnd({ animated: false });
              }}
              onContentSizeChange={() => {
                if (isNearBottom.current && !isWelcome) scrollViewRef.current?.scrollToEnd({ animated: true });
              }}
            >
              {!isHistoryLoaded ? (
                <ActivityIndicator color={colors.accent} style={{ marginTop: 40 }} accessibilityLabel="Loading conversation" />
              ) : isWelcome ? (
                <View style={chatStyles.welcome}>

                  <Text style={[chatStyles.eyebrow, { color: colors.muted }]}>{welcomeGreeting}</Text>
                  <Text style={[chatStyles.welcomeTitle, { color: colors.text }]}>
                    {welcomeQuestion}
                  </Text>
                  <Text style={[chatStyles.welcomeSubtitle, { color: colors.muted }]}>
                    {supportType === 'auth' ? 'Get help with your account, verification or sign-in.' : 'Make sense of spending, manage MoMo, or ask a question.'}
                  </Text>
                  {!!user?.id && supportType !== 'auth' && !hidden &&
                    <SupportInsights userId={user.id} colors={colors} onPrompt={handleQuickPrompt} />}
                  <View style={chatStyles.capsuleContainer}>
                    {(showAllPrompts ? quickPrompts : quickPrompts.slice(0, 3)).map((promptText) => {
                      const Icon = promptText.includes('budget') ? PieChart
                        : promptText.includes('balance') || promptText.includes('spend today') ? Landmark
                        : promptText.includes('expense') || promptText.includes('spent') || promptText.includes('overspending') ? ArrowUpRight
                        : promptText === 'Check for problems' ? Stethoscope
                        : promptText === 'Help Guides (Offline)' ? BookOpen
                        : promptText.includes('MoMo') ? Zap : MessageSquare;
                      return (
                        <TouchableOpacity
                          key={promptText}
                          onPress={() => handleQuickPrompt(promptText)}
                          activeOpacity={0.7}
                          style={[chatStyles.capsulePill, { backgroundColor: colors.surface, borderColor: colors.border }]}
                          accessibilityRole="button"
                        >
                          <Icon size={16} color={colors.accent} strokeWidth={1.8} />
                          <Text style={[chatStyles.capsuleText, { color: colors.text }]}>{promptText}</Text>
                        </TouchableOpacity>
                      );
                    })}
                    {quickPrompts.length > 3 && (
                      <TouchableOpacity style={chatStyles.morePrompts} onPress={() => setShowAllPrompts(open => !open)}
                        accessibilityRole="button" accessibilityState={{ expanded: showAllPrompts }}>
                        <Text style={{ color: colors.accent, fontSize: 14, fontWeight: '600' }}>
                          {showAllPrompts ? 'Show fewer' : 'More suggestions'}
                        </Text>
                        {showAllPrompts ? <ChevronUp size={17} color={colors.accent} /> : <ChevronDown size={17} color={colors.accent} />}
                      </TouchableOpacity>
                    )}
                  </View>
                </View>
              ) : messages.filter((msg) => msg.id !== 'default_greeting').map((msg, index, thread) => {
                if (msg.call) {
                  const call = msg.call;
                  return <View key={msg.id} style={chatStyles.messageGroup}>
                    <CallSummary call={call} turns={thread} colors={colors} display={display}
                      again={()=>{if(!request.current&&!dictating){void handleSelectPersona(call.persona);openVoice()}}}/>
                  </View>;
                }
                const isUser = msg.role === 'user';
                const stamp = messageTime(msg);
                const previous = index > 0 ? messageTime(thread[index - 1]) : null;
                return (
                  <ReplyGesture key={msg.id || index} onReply={() => replyTo(msg)} color={colors.accent}
                    disabled={chatMutation.isPending || !!msg.stopped || msg.status === 'failed'}>
                  <View style={chatStyles.messageGroup}>
                    {stamp && stamp.toDateString() !== previous?.toDateString() && (
                      <Text style={[chatStyles.day, { color: colors.muted }]}>
                        {stamp.toDateString() === new Date().toDateString() ? 'Today' : stamp.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                      </Text>
                    )}
                    {isUser ? (
                      <View style={[chatStyles.userMessage, (msg.assistantReaction || msg.reaction) ? {marginTop:6} : null]}>
                        <TouchableOpacity
                          onLongPress={() => {if(!dictating)handleMessagePress(msg)}}
                          delayLongPress={300}
                          activeOpacity={0.85}
                          onPress={()=>tapBubble(msg)}
                          style={[chatStyles.userBubble,{backgroundColor:colors.outgoing}]}
                          accessibilityHint="Long press for reactions and message options"
                        >
                          {!!msg.quote && <Text numberOfLines={2} style={chatStyles.quotedText}>{display(msg.quote)}</Text>}
                          {!hidden && msg.imageUri && !msg.image_mime_type?.startsWith('image/') && <Text style={{ color: '#caefde' }}>{msg.attachmentName || 'Attached file'}</Text>}
                          {!hidden && msg.imageUri && msg.image_mime_type?.startsWith('image/') && (
                            <Image source={{ uri: msg.imageUri }} style={chatStyles.messageImage} resizeMode="cover" accessibilityLabel="Attached image" />
                          )}
                          <Text style={[chatStyles.messageText, { color: '#fff' }]}>{display(msg.content)}</Text>
                          <Reaction message={msg} colors={colors} open={()=>handleMessagePress(msg)}/>
                        </TouchableOpacity>
                        {msg.status === 'failed' && (
                          <TouchableOpacity disabled={chatMutation.isPending} onPress={() => handleRetryMessage(msg)} style={chatStyles.retryButton} accessibilityRole="button">
                            <RotateCcw size={14} color={isDark ? '#fca5a5' : '#ba1a1a'} />
                            <Text style={{ color: isDark ? '#fca5a5' : '#ba1a1a', fontSize: 12, flexShrink: 1 }}>
                              {msg.image_mime_type && !msg.image_base64 ? 'Tap to reattach your file' : 'No reply. Check your ledger before retrying. Tap to retry.'}
                            </Text>
                          </TouchableOpacity>
                        )}
                        {msg.stopped && <Text style={[chatStyles.deliveryStatus, { color: colors.muted }]}>Reply stopped · Check your ledger before resending.</Text>}
                        {!msg.stopped && msg.status === 'sent' && thread[index+1]?.role === 'model' && !thread[index+1].call && (
                          <Text style={[chatStyles.deliveryStatus,{color:colors.muted}]}>Seen</Text>
                        )}
                        {msg.status === 'sending' && <Text style={[chatStyles.deliveryStatus, { color: colors.muted }]}>Sending…</Text>}
                      </View>
                    ) : (
                      <View>
                        {(() => {
                          const { cleanText, proposedTxs, autonomousTxs, proposedBudgets } = parseAssistantInteractivePayloads(msg.content);
                          return (
                            <View>
                              {!!cleanText && <TouchableOpacity onLongPress={() => {if(!dictating)handleMessagePress(msg)}}
                                onPress={()=>tapBubble(msg)} delayLongPress={300} activeOpacity={0.9}
                                accessibilityHint="Long press for reactions and message options"
                                style={[chatStyles.userBubble, {alignSelf:'flex-start',maxWidth:'86%',backgroundColor:colors.bubble,marginTop:msg.reaction?6:0}]}>
                                {parseMarkdown(display(cleanText), colors.text)}
                                <Reaction message={msg} colors={colors} open={()=>handleMessagePress(msg)}/>
                              </TouchableOpacity>}
                              {playingId===msg.id&&<TouchableOpacity onPress={stopSpeech} style={{padding:12}}><Text style={{color:colors.accent}}>Stop reading</Text></TouchableOpacity>}

                              {/* 1. Proposed Advisor Transaction Confirmation Cards */}
                              {hidden && !!(proposedTxs.length || autonomousTxs.length || proposedBudgets.length) &&
                                <Text style={{ color: colors.muted }}>Show amounts to review this card.</Text>}
                              {!hidden && proposedTxs.length > 1 &&
                                !proposedTxs.every(
                                  (_, idx) =>
                                    cardActionStates[`${msg.id}_tx_${idx}`] === 'saved' ||
                                    cardActionStates[msg.id] === 'saved'
                                ) && (
                                  <View style={chatStyles.multiCardHeader}>
                                    <Text style={[chatStyles.multiCardTitle, { color: colors.text }]}>
                                      {proposedTxs.length} Proposed Transactions
                                    </Text>
                                    <TouchableOpacity
                                      onPress={() => confirmCards(msg, proposedTxs)}
                                      disabled={proposedTxs.some(
                                        (_, idx) => cardActionStates[`${msg.id}_tx_${idx}`] === 'saving'
                                      )}
                                      style={[chatStyles.confirmAllBtn, { backgroundColor: '#0d631b' }]}
                                    >
                                      {proposedTxs.some(
                                        (_, idx) => cardActionStates[`${msg.id}_tx_${idx}`] === 'saving'
                                      ) ? (
                                        <ActivityIndicator size="small" color="white" />
                                      ) : (
                                        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                                          <Check size={14} color="white" style={{ marginRight: 4 }} />
                                          <Text style={chatStyles.confirmAllBtnText}>Confirm ({proposedTxs.filter((_, i) => cardActionStates[`${msg.id}_tx_${i}`] !== 'saved').length})</Text>
                                        </View>
                                      )}
                                    </TouchableOpacity>
                                  </View>
                                )}

                              {!hidden && proposedTxs.map((ptx, idx) => {
                                const cardKey = proposedTxs.length > 1 ? `${msg.id}_tx_${idx}` : msg.id;
                                const state =
                                  msg.savedCards?.includes(cardKey) ? 'saved' : cardActionStates[cardKey] ||
                                  (cardActionStates[msg.id] === 'saved' ? 'saved' : 'idle');
                                const wallet = proposalWallet(ptx.wallet_name, accounts || []);
                                const kind = ptx.transaction_type === 'income' ? 'Income' : 'Expense';
                                const today = new Date().toISOString().slice(0, 10);
                                const date = ptx.transaction_date || today;
                                const details = [
                                  ['Description', ptx.description || ptx.category_name],
                                  ['Category', ptx.category_name],
                                  ['Wallet', wallet?.name || ptx.wallet_name || 'Choose in Edit'],
                                  ['Date', date === today ? 'Today' : date],
                                ];
                                return (
                                  <Animated.View entering={FadeInDown.duration(240)} key={cardKey} style={[chatStyles.interactiveCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                                    <Text style={[chatStyles.cardBadgeText, { color: colors.accent, letterSpacing: 1.3 }]}>
                                      {kind.toUpperCase()}{proposedTxs.length > 1 ? `  ${idx + 1}/${proposedTxs.length}` : ''}
                                    </Text>
                                    <Text adjustsFontSizeToFit numberOfLines={1} style={[chatStyles.cardAmount, { color: colors.text }]}>
                                      <Text style={{ fontSize: 19 }}>GH₵ </Text>{formatGHS(ptx.amount).replace(/^₵\s*/, '')}
                                    </Text>
                                    <View style={chatStyles.details}>
                                      {details.map(([label, value]) => (
                                        <View style={chatStyles.detailRow} key={label}>
                                          <Text style={{ fontSize: 14, color: colors.muted }}>{label}</Text>
                                          <Text style={[chatStyles.detailValue, { color: colors.text }]}>{value}</Text>
                                        </View>
                                      ))}
                                    </View>

                                    {state === 'saved' ? (
                                      <Animated.View entering={FadeIn.duration(220)}
                                        style={[
                                          chatStyles.cardSavedBanner,
                                          {
                                            backgroundColor: isDark
                                              ? 'rgba(74, 222, 128, 0.15)'
                                              : 'rgba(13, 99, 27, 0.1)',
                                          },
                                        ]}
                                      >
                                        <CheckCircle2 size={16} color={colors.accent} />
                                        <Text style={[chatStyles.cardSavedText, { color: colors.accent }]}>
                                          Saved to Ledger • Balance updated
                                        </Text>
                                      </Animated.View>
                                    ) : (
                                      <View style={chatStyles.cardButtonRow}>
                                        {!msg.voiceRecovery && <TouchableOpacity accessibilityRole="button"
                                          onPress={() => handleEditInForm(ptx, msg.transactionIds?.[idx])}
                                          disabled={state === 'saving'}
                                          style={[chatStyles.cardSecondaryBtn, { backgroundColor: colors.userBubble, borderWidth: 0, borderRadius: 24 }]}>
                                          <Edit3 size={15} color={colors.accent} />
                                          <Text style={[chatStyles.cardSecondaryBtnText, { color: colors.accent }]}>Edit</Text>
                                        </TouchableOpacity>}
                                        <TouchableOpacity accessibilityRole="button"
                                          onPress={() => confirmCards(msg, proposedTxs, idx)}
                                          disabled={state === 'saving'}
                                          style={[chatStyles.cardPrimaryBtn, chatStyles.saveButton]}>
                                          {state === 'saving' ? <ActivityIndicator size="small" color="white" /> : <>
                                            <Check size={17} color="white" />
                                            <Text style={[chatStyles.cardPrimaryBtnText, { flexShrink: 1 }]}>{msg.voiceRecovery ? 'Retry same save' : 'Save ' + kind.toLowerCase()}</Text>
                                          </>}
                                        </TouchableOpacity>
                                      </View>
                                    )}
                                  </Animated.View>
                                );
                              })}

                              {/* 2. Autonomous Auto-Pilot Mutation Cards with Instant Undo */}
                              {!hidden && autonomousTxs.map((atx, idx) => {
                                const cardKey = autonomousTxs.length > 1 ? `${msg.id}_auto_${idx}` : msg.id;
                                const state =
                                  cardActionStates[cardKey] ||
                                  (cardActionStates[msg.id] === 'undone' ? 'undone' : 'idle');
                                return (
                                  <View
                                    key={cardKey}
                                    style={[
                                      chatStyles.interactiveCard,
                                      {
                                        backgroundColor: colors.surface,
                                        borderColor: isDark ? 'rgba(74, 222, 128, 0.4)' : 'rgba(13, 99, 27, 0.3)',
                                      },
                                    ]}
                                  >
                                    <View style={chatStyles.cardBadgeRow}>
                                      <View
                                        style={[
                                          chatStyles.cardBadgePill,
                                          {
                                            backgroundColor: isDark
                                              ? 'rgba(74, 222, 128, 0.18)'
                                              : 'rgba(13, 99, 27, 0.12)',
                                          },
                                        ]}
                                      >
                                        <Zap size={13} color={colors.accent} />
                                        <Text style={[chatStyles.cardBadgeText, { color: colors.accent }]}>
                                          ⚡ Auto-Pilot Executed {autonomousTxs.length > 1 ? `(${idx + 1}/${autonomousTxs.length})` : ''}
                                        </Text>
                                      </View>
                                    </View>

                                    <Text style={[chatStyles.cardAmount, { color: colors.accent }]}>
                                      {formatGHS(atx.amount)}
                                    </Text>

                                    <View style={chatStyles.cardDetails}>
                                      <Text style={[chatStyles.cardDetailText, { color: colors.text }]}>
                                        <Text style={{ color: colors.muted }}>Category: </Text>
                                        {atx.category_name}
                                      </Text>
                                      {atx.wallet_name && (
                                        <Text style={[chatStyles.cardDetailText, { color: colors.text }]}>
                                          <Text style={{ color: colors.muted }}>Wallet: </Text>
                                          {atx.wallet_name}
                                        </Text>
                                      )}
                                      {atx.description && (
                                        <Text style={[chatStyles.cardDetailText, { color: colors.text }]}>
                                          <Text style={{ color: colors.muted }}>Note: </Text>
                                          {atx.description}
                                        </Text>
                                      )}
                                    </View>

                                    {state === 'undone' ? (
                                      <View
                                        style={[
                                          chatStyles.cardSavedBanner,
                                          {
                                            backgroundColor: isDark
                                              ? 'rgba(239, 68, 68, 0.15)'
                                              : 'rgba(220, 38, 38, 0.1)',
                                          },
                                        ]}
                                      >
                                        <RotateCcw size={15} color="#ef4444" />
                                        <Text style={[chatStyles.cardSavedText, { color: '#ef4444' }]}>
                                          Undone • Removed from Ledger
                                        </Text>
                                      </View>
                                    ) : (
                                      <TouchableOpacity
                                        onPress={() => handleUndoAutonomousTransaction(cardKey, atx.id)}
                                        style={[
                                          chatStyles.cardUndoBtn,
                                          {
                                            borderColor: isDark ? 'rgba(239, 68, 68, 0.4)' : 'rgba(220, 38, 38, 0.3)',
                                          },
                                        ]}
                                      >
                                        <RotateCcw size={15} color={isDark ? '#f87171' : '#dc2626'} style={{ marginRight: 6 }} />
                                        <Text
                                          style={[
                                            chatStyles.cardUndoBtnText,
                                            { color: isDark ? '#f87171' : '#dc2626' },
                                          ]}
                                        >
                                          Undo Transaction (Remove)
                                        </Text>
                                      </TouchableOpacity>
                                    )}
                                  </View>
                                );
                              })}

                              {/* 3. Proposed Budget Confirmation Cards */}
                              {!hidden && proposedBudgets.map((pbg, idx) => {
                                const cardKey = proposedBudgets.length > 1 ? `${msg.id}_bgt_${idx}` : msg.id;
                                const state =
                                  cardActionStates[cardKey] ||
                                  (cardActionStates[msg.id] === 'saved' ? 'saved' : 'idle');
                                return (
                                  <View
                                    key={cardKey}
                                    style={[
                                      chatStyles.interactiveCard,
                                      {
                                        backgroundColor: colors.surface,
                                        borderColor: isDark ? 'rgba(168, 85, 247, 0.4)' : 'rgba(147, 51, 234, 0.3)',
                                      },
                                    ]}
                                  >
                                    <View style={chatStyles.cardBadgeRow}>
                                      <View
                                        style={[
                                          chatStyles.cardBadgePill,
                                          {
                                            backgroundColor: isDark
                                              ? 'rgba(168, 85, 247, 0.18)'
                                              : 'rgba(147, 51, 234, 0.12)',
                                          },
                                        ]}
                                      >
                                        <PieChart size={13} color={colors.accent} />
                                        <Text style={[chatStyles.cardBadgeText, { color: colors.accent }]}>
                                          Proposed Monthly Budget {proposedBudgets.length > 1 ? `(${idx + 1}/${proposedBudgets.length})` : ''}
                                        </Text>
                                      </View>
                                    </View>

                                    <Text style={[chatStyles.cardAmount, { color: colors.accent }]}>
                                      {formatGHS(pbg.monthly_limit)}
                                    </Text>

                                    <Text style={[chatStyles.cardDetailText, { color: colors.text, marginBottom: 12 }]}>
                                      <Text style={{ color: colors.muted }}>Category: </Text>
                                      {pbg.category_name}
                                    </Text>

                                    {state === 'saved' ? (
                                      <View
                                        style={[
                                          chatStyles.cardSavedBanner,
                                          {
                                            backgroundColor: isDark
                                              ? 'rgba(168, 85, 247, 0.15)'
                                              : 'rgba(147, 51, 234, 0.1)',
                                          },
                                        ]}
                                      >
                                        <CheckCircle2 size={16} color={colors.accent} />
                                        <Text style={[chatStyles.cardSavedText, { color: colors.accent }]}>
                                          Budget limit active
                                        </Text>
                                      </View>
                                    ) : (
                                      <TouchableOpacity
                                        onPress={() => handleConfirmProposedBudget(cardKey, pbg)}
                                        disabled={state === 'saving'}
                                        style={[chatStyles.cardPrimaryBtn, { backgroundColor: '#0d631b' }]}
                                      >
                                        {state === 'saving' ? (
                                          <ActivityIndicator size="small" color="white" />
                                        ) : (
                                          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                                            <Check size={16} color="white" style={{ marginRight: 6 }} />
                                            <Text style={chatStyles.cardPrimaryBtnText}>Set Budget Limit</Text>
                                          </View>
                                        )}
                                      </TouchableOpacity>
                                    )}
                                  </View>
                                );
                              })}
                            </View>
                          );
                        })()}
                        {msg.actions && msg.actions.length > 0 && (
                          <View style={chatStyles.actionRow}>
                            {msg.actions.map((act) => {
                              const { label, icon: IconComp } = renderActionBadgeLabel(act);
                              return (
                                <TouchableOpacity
                                  key={act}
                                  onPress={() => handleActionCardPress(act)}
                                  style={[chatStyles.actionChip, { backgroundColor: colors.surface, borderColor: colors.border }]}
                                  accessibilityRole="button"
                                >
                                  <IconComp size={16} color={colors.accent} />
                                  <Text style={{ color: colors.text, fontSize: 13, flexShrink: 1 }}>{label}</Text>
                                </TouchableOpacity>
                              );
                            })}
                          </View>
                        )}
                      </View>
                    )}
                  </View>
                  </ReplyGesture>
                );
              })}

              {!isWelcome && !lastMessage?.call && lastMessage?.role === 'model' && !chatMutation.isPending && !showEscalate && <>
                {!!user?.id && supportType !== 'auth' && !hidden && latestTopic && chartId===lastMessage.id &&
                  <SupportInsights key={lastMessage.id} initial={latestTopic} userId={user.id} colors={colors} onPrompt={handleQuickPrompt} />}
                {latestTopic && <ScrollView horizontal style={{flexGrow:0}} showsHorizontalScrollIndicator={false} contentContainerStyle={{alignItems:"center",gap:8,paddingVertical:10}}>
                  {!!user?.id && supportType !== 'auth' && !hidden && <TouchableOpacity accessibilityRole="button"
                    accessibilityState={{expanded:chartId===lastMessage.id}} onPress={()=>setChartId(chartId===lastMessage.id?'':lastMessage.id)}
                    style={[chatStyles.actionChip,{backgroundColor:colors.userBubble,borderColor:colors.userBubble,borderRadius:22}]}>
                    <PieChart size={16} color={colors.accent}/>
                    <Text style={{color:colors.accent,fontWeight:'600'}}>{chartId===lastMessage.id?'Hide chart':latestTopic+' chart'}</Text>
                  </TouchableOpacity>}
                  {suggestions(lastMessage.content, supportType === 'auth').map(prompt =>
                    <TouchableOpacity key={prompt} accessibilityRole="button" onPress={() => handleQuickPrompt(prompt)}
                      style={[chatStyles.actionChip, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                      <Text style={{ color: colors.accent, flexShrink: 1 }}>{prompt}</Text>
                    </TouchableOpacity>)}
                </ScrollView>}
              </>}

              {chatMutation.isPending && !!streamText && (
                <View style={[chatStyles.userBubble,{backgroundColor:colors.bubble,maxWidth:'86%'}]}>
                  <Text style={[chatStyles.messageText, { color: colors.text }]}>{display(streamText)}</Text>
                </View>
              )}
              {chatMutation.isPending && !streamText && (
                <Typing colors={colors}/>
              )}

              {/* Problem Reporting Card */}
              {showEscalate && !escalatedTicket && (
                <GlassSurface radius={22} style={{ marginBottom: 16 }}>
                  <View className="p-5 items-center">
                    <View className="w-10 h-10 rounded-full bg-primary/15 items-center justify-center mb-2">
                      <MessageSquare size={20} color={isDark ? '#4ade80' : '#0d631b'} />
                    </View>
                    <Text className={`font-headline font-bold text-sm text-center mb-1 ${isDark ? 'text-dark-on-surface' : 'text-on-surface'}`}>
                      Report a Problem
                    </Text>
                    <Text className={`font-body text-xs text-center mb-4 ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
                      Need assistance from our team? Send your question and device diagnostics directly to CediSmart customer support.
                    </Text>
                    <View className="flex-row space-x-3 w-full">
                      <TouchableOpacity
                        onPress={() => setShowEscalate(false)}
                        className={`flex-1 py-3 rounded-xl items-center justify-center border ${isDark ? 'border-white/10' : 'border-gray-200'}`}
                      >
                        <Text className={`font-headline font-bold text-xs ${isDark ? 'text-gray-300' : 'text-gray-600'}`}>
                          Cancel
                        </Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => escalateMutation.mutate()}
                        disabled={escalateMutation.isPending}
                        className="flex-1 bg-primary py-3 rounded-xl flex-row items-center justify-center shadow-sm"
                      >
                        {escalateMutation.isPending ? (
                          <ActivityIndicator size="small" color="white" />
                        ) : (
                          <Text className="text-white font-headline font-bold text-xs">
                            Send Report
                          </Text>
                        )}
                      </TouchableOpacity>
                    </View>
                  </View>
                </GlassSurface>
              )}

              {/* User-Facing Problem Report Status Tracker */}
              {escalatedTicket && (
                <GlassSurface radius={22} style={{ marginBottom: 16 }}>
                  <View className="p-5">
                    <View className="flex-row items-center justify-between mb-3">
                      <View className="flex-row items-center">
                        <MessageSquare size={18} color={isDark ? '#4ade80' : '#0d631b'} />
                        <Text className={`font-headline font-bold text-sm ml-2 ${isDark ? 'text-white' : 'text-charcoal'}`}>
                          Report #{escalatedTicket.number}
                        </Text>
                      </View>
                      <TouchableOpacity
                        onPress={() => checkLiveTicketStatus()}
                        disabled={isCheckingTicket}
                        className="flex-row items-center px-3 py-1.5 rounded-full bg-primary/10"
                      >
                        {isCheckingTicket ? (
                          <ActivityIndicator size="small" color={isDark ? '#4ade80' : '#0d631b'} />
                        ) : (
                          <>
                            <RefreshCw size={12} color={isDark ? '#4ade80' : '#0d631b'} />
                            <Text className={`font-headline font-bold text-[10px] ml-1.5 ${isDark ? 'text-[#4ade80]' : 'text-primary'}`}>
                              Check Status
                            </Text>
                          </>
                        )}
                      </TouchableOpacity>
                    </View>

                    {/* 4-Step Progress Indicator: Report received → Investigating → Fix being tested → Update available */}
                    <View className="flex-row items-center justify-between mb-4 mt-2 px-1">
                      {[
                        { step: 1, label: 'Received' },
                        { step: 2, label: 'Investigating' },
                        { step: 3, label: 'Fix in QA' },
                        { step: 4, label: 'Update Ready' },
                      ].map((st) => {
                        const currentStage = ticketStatus?.stage_step || 1;
                        const isDone = currentStage > st.step;
                        const isCurrent = currentStage === st.step;
                        return (
                          <View key={st.step} className="items-center flex-1">
                            <View
                              className={`w-7 h-7 rounded-full items-center justify-center mb-1 ${
                                isDone
                                  ? 'bg-success'
                                  : isCurrent
                                    ? 'bg-primary'
                                    : isDark
                                      ? 'bg-white/10'
                                      : 'bg-black/10'
                              }`}
                            >
                              {isDone ? (
                                <CheckCircle2 size={14} color="white" />
                              ) : isCurrent ? (
                                <ActivityIndicator size="small" color="white" />
                              ) : (
                                <Text className={`font-bold text-[10px] ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
                                  {st.step}
                                </Text>
                              )}
                            </View>
                            <Text
                              className={`text-[9px] font-headline text-center ${
                                isCurrent || isDone
                                  ? isDark
                                    ? 'text-white font-bold'
                                    : 'text-charcoal font-bold'
                                  : isDark
                                    ? 'text-gray-400'
                                    : 'text-gray-500'
                              }`}
                              numberOfLines={1}
                            >
                              {st.label}
                            </Text>
                          </View>
                        );
                      })}
                    </View>

                    <Text className={`font-body text-xs leading-relaxed ${isDark ? 'text-gray-300' : 'text-gray-600'}`}>
                      {ticketStatus?.status_description ||
                        'Your report and device diagnostics have been logged with CediSmart Support. Our team is working on it.'}
                    </Text>
                  </View>
                </GlassSurface>
              )}
            </ScrollView>
            {showScrollToBottom && !isWelcome && (
              <TouchableOpacity
                onPress={scrollToLatest}
                style={[chatStyles.scrollButton, { backgroundColor: colors.surface, borderColor: colors.border }]}
                accessibilityRole="button"
                accessibilityLabel="Scroll to latest message"
              >
                <ArrowDown size={20} color={colors.text} />
              </TouchableOpacity>
            )}
          </View>

          <View style={[chatStyles.composerArea, { paddingBottom: compactHeader?6:Math.max(insets.bottom, 8), backgroundColor: colors.background }]}>
            {!!copiedMessageId && <Text accessibilityLiveRegion="polite" style={{color:colors.accent,textAlign:'center'}}>Copied</Text>}
            {hidden && <TouchableOpacity onPress={togglePrivacy}><Text style={{color:colors.accent,textAlign:'center',padding:8}}>Amounts hidden · Show</Text></TouchableOpacity>}
            {(autoPilot || deepAudit || language !== 'en' || autoSpeak) && (
              <View style={chatStyles.activeModesBar}>
                {autoPilot && (
                  <TouchableOpacity
                    onPress={() => handleToggleAutoPilot(false)}
                    style={[chatStyles.modeBadge, { backgroundColor: isDark ? 'rgba(74, 222, 128, 0.15)' : 'rgba(13, 99, 27, 0.12)', borderColor: colors.accent }]}
                  >
                    <Zap size={11} color={colors.accent} />
                    <Text style={[chatStyles.modeBadgeText, { color: colors.accent }]}>Auto-Pilot ON ✕</Text>
                  </TouchableOpacity>
                )}
                {deepAudit && (
                  <TouchableOpacity
                    onPress={() => handleToggleDeepAudit(false)}
                    style={[chatStyles.modeBadge, { backgroundColor: isDark ? 'rgba(168, 85, 247, 0.15)' : 'rgba(147, 51, 234, 0.12)', borderColor: '#a855f7' }]}
                  >
                    <Sparkles size={11} color={colors.accent} />
                    <Text style={[chatStyles.modeBadgeText, { color: colors.accent }]}>Deep Audit ✕</Text>
                  </TouchableOpacity>
                )}
                {language === 'pidgin' && (
                  <TouchableOpacity
                    onPress={() => handleSetLanguage('en')}
                    style={[chatStyles.modeBadge, { backgroundColor: isDark ? 'rgba(234, 179, 8, 0.15)' : 'rgba(202, 138, 4, 0.12)', borderColor: '#eab308' }]}
                  >
                    <Text style={[chatStyles.modeBadgeText, { color: '#eab308' }]}>🇬🇭 Pidgin ✕</Text>
                  </TouchableOpacity>
                )}
                {language === 'twi' && (
                  <TouchableOpacity
                    onPress={() => handleSetLanguage('en')}
                    style={[chatStyles.modeBadge, { backgroundColor: isDark ? 'rgba(234, 179, 8, 0.15)' : 'rgba(202, 138, 4, 0.12)', borderColor: '#eab308' }]}
                  >
                    <Text style={[chatStyles.modeBadgeText, { color: '#eab308' }]}>🇬🇭 Twi ✕</Text>
                  </TouchableOpacity>
                )}
                {autoSpeak && (
                  <TouchableOpacity
                    onPress={() => handleToggleAutoSpeak(false)}
                    style={[chatStyles.modeBadge, { backgroundColor: isDark ? 'rgba(56, 189, 248, 0.15)' : 'rgba(2, 132, 199, 0.12)', borderColor: '#38bdf8' }]}
                  >
                    <AudioLines size={11} color="#38bdf8" />
                    <Text style={[chatStyles.modeBadgeText, { color: '#38bdf8' }]}>Auto-Speak ✕</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}
            {chatMutation.isPending && (
              <TouchableOpacity onPress={cancelReply} style={chatStyles.stopReply} accessibilityRole="button">
                <Square size={13} color="#fff" fill="#fff" />
                <Text style={{ fontWeight: '600', color: '#fff' }}>Stop generating</Text>
              </TouchableOpacity>
            )}
            {!!quote && <View style={[chatStyles.quoteBar, { backgroundColor: colors.userBubble }]}>
              <Reply size={17} color={colors.accent} />
              <Text numberOfLines={2} style={{ flex: 1, color: colors.text }}>{display(quote)}</Text>
              <TouchableOpacity style={chatStyles.iconButton} accessibilityRole="button" accessibilityLabel="Cancel reply" onPress={() => setQuote('')}>
                <X size={17} color={colors.text} />
              </TouchableOpacity>
            </View>}
            {dictating ? <Dictation colors={colors} finish={text=>{
              dictate(false);
              if(text){setInput(text);setTimeout(()=>textInputRef.current?.focus(),120)}
            }}/> : <View style={chatStyles.composer}>
              {attachedImage && (
                <View style={chatStyles.attachmentPreview}>
                  {!hidden && attachedImage.mimeType.startsWith('image/')
                    ? <Image source={{ uri: attachedImage.uri }} style={chatStyles.attachmentThumbnail} accessibilityLabel="Image ready to send" />
                    : <Paperclip size={22} color={colors.accent} />}
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.text, fontSize: 14, fontWeight: '500' }}>{hidden ? 'Attachment hidden' : attachedImage.name || 'Image attached'}</Text>
                    <Text style={{ color: colors.muted, fontSize: 12, marginTop: 3 }}>Add a message or send to analyse</Text>
                  </View>
                  <TouchableOpacity onPress={() => setAttachedImage(null)} style={chatStyles.iconButton} accessibilityRole="button" accessibilityLabel="Remove attachment">
                    <X size={18} color={colors.muted} />
                  </TouchableOpacity>
                </View>
              )}
              <View style={chatStyles.composerToolbar}>
                <View style={[chatStyles.textField, lift, { backgroundColor: colors.surface, borderColor: colors.border }]}>
                  <TouchableOpacity
                    onPress={() => {
                      Haptics.selectionAsync().catch(() => {});
                      Keyboard.dismiss();
                      setAttachmentsOnly(true);
                      setShowAttachMenu(true);
                    }}
                    disabled={!isHistoryLoaded || chatMutation.isPending}
                    style={chatStyles.iconButton}
                    accessibilityRole="button"
                    accessibilityLabel="Add attachment"
                    accessibilityState={{ disabled: !isHistoryLoaded || chatMutation.isPending }}
                  >
                    <Plus size={23} color={colors.text} strokeWidth={1.7} />
                  </TouchableOpacity>
                  <TextInput
                    ref={textInputRef}
                    style={[chatStyles.input, { color: colors.text }]}
                    placeholder={attachedImage ? 'Ask about this attachment…' : 'Message '+VOICE_PERSONAS[voicePersona].name}
                    placeholderTextColor={colors.muted}
                    value={input}
                    onChangeText={setInput}
                    multiline
                    numberOfLines={Platform.OS === 'web' ? 1 : undefined}
                    textAlignVertical="center"
                    textAlign={!input && !attachedImage ? 'center' : 'left'}
                    editable={isHistoryLoaded && !chatMutation.isPending}
                    accessibilityLabel="Message CediSmart AI"
                  />
                  <TouchableOpacity
                    onPress={input.trim() || attachedImage ? handleSend : ()=>{Keyboard.dismiss();stopSpeech();dictate(true)}}
                    disabled={!isHistoryLoaded || chatMutation.isPending}
                    style={{...circle(44,input.trim() || attachedImage ? colors.outgoing:'transparent'),marginRight:4}}
                    accessibilityRole="button"
                    accessibilityLabel={chatMutation.isPending ? 'Waiting for response' : input.trim() || attachedImage ? 'Send message' : 'Dictate message'}
                  >
                    {chatMutation.isPending ? <ActivityIndicator size="small" color={colors.accent} />
                      : input.trim() || attachedImage ? <ArrowUp size={22} color="white" />
                      : <Mic size={23} color={colors.text} />}
                  </TouchableOpacity>
                </View>
              </View>
            </View>}
            {!compactHeader && !dictating && <View style={{flexDirection:'row',justifyContent:'space-evenly',alignItems:'center',marginTop:12}}>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Return to app" style={chatStyles.iconButton} onPress={onClose}><Home color={colors.muted} size={23}/></TouchableOpacity>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Latest message" onPress={scrollToLatest} style={{...circle(44,colors.userBubble),width:74}}><MessageSquare color={colors.accent} fill={colors.accent} size={22}/></TouchableOpacity>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Chat tools" style={chatStyles.iconButton} onPress={()=>{setAttachmentsOnly(false);setShowAttachMenu(true)}} disabled={!isHistoryLoaded||chatMutation.isPending}><LayoutGrid color={colors.muted} size={23}/></TouchableOpacity>
            </View>}
          </View>
        </KeyboardAvoidingView>
        {picker&&<AssistantPicker top={insets.top+(compactHeader?79:115)} colors={colors} persona={voicePersona} onSelect={handleSelectPersona} onDismiss={()=>setPicker(false)}/>}
        {selected&&<MessageMenu message={selected} hidden={hidden} colors={colors} close={()=>selectMessage('')}
          react={emoji=>reactTo(selected,emoji)} reply={()=>replyTo(selected)}
          copy={()=>setCopiedMessageId(selected.id)} edit={()=>{setInput(selected.content);textInputRef.current?.focus()}}
          playing={playingId===selected.id} speak={quiet?undefined:()=>playingId===selected.id?stopSpeech():void speakText(voiceText(selected.content),selected.id,true)}/>}
        <Modal visible={showAttachMenu} transparent animationType="fade" onRequestClose={() => setShowAttachMenu(false)}>
          <View style={chatStyles.sheetBackdrop}>
            <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1} onPress={() => setShowAttachMenu(false)} accessibilityRole="button" accessibilityLabel="Dismiss chat tools" />
            <View style={[chatStyles.sheet, { backgroundColor: colors.surface, maxHeight: '90%', paddingBottom: Math.max(insets.bottom, 20) }]}>
              <View style={chatStyles.sheetHeader}>
                <Text style={[chatStyles.sheetTitle, { color: colors.text }]}>{attachmentsOnly ? 'Add attachment' : 'Chat tools'}</Text>
                <TouchableOpacity onPress={() => setShowAttachMenu(false)} style={chatStyles.iconButton} accessibilityRole="button" accessibilityLabel="Close chat tools">
                  <X size={20} color={colors.muted} />
                </TouchableOpacity>
              </View>
              <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                {attachmentsOnly ? (
                <View style={chatStyles.attachmentOptions}>
                  {[
                    { label: 'Camera', icon: Camera, onPress: handleLaunchCamera },
                    { label: 'Photos', icon: ImageIcon, onPress: handlePickPhotos },
                    { label: 'Files', icon: Paperclip, onPress: handlePickDocument },
                  ].map(({ label, icon: Icon, onPress }) => (
                    <TouchableOpacity key={label} onPress={onPress} style={[chatStyles.attachmentOption, { borderColor: colors.border }]} accessibilityRole="button">
                      <Icon size={22} color={colors.accent} strokeWidth={1.7} />
                      <Text style={{ color: colors.text, fontSize: 13, marginTop: 4 }}>{label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>

                ) : <>
                <Text style={[chatStyles.sheetSectionLabel, { color: colors.muted, marginTop: 18 }]}>Language & Dialect</Text>
                <View style={[chatStyles.segmentedPillContainer, { backgroundColor: isDark ? '#141a16' : '#f0f3f0', borderColor: colors.border }]}>
                  {[
                    { key: 'en', label: '🇬🇭 English' },
                    { key: 'pidgin', label: '💬 Pidgin' },
                    { key: 'twi', label: '🇬🇭 Twi' },
                  ].map(({ key, label }) => {
                    const isSelected = language === key;
                    return (
                      <TouchableOpacity
                        key={key}
                        onPress={() => handleSetLanguage(key as any)}
                        style={[
                          chatStyles.segmentedPillItem,
                          isSelected && { backgroundColor: '#0d631b', elevation: 1 },
                        ]}
                      >
                        <Text style={[
                          chatStyles.segmentedPillText,
                          { color: isSelected ? '#ffffff' : colors.text, fontWeight: isSelected ? '700' : '500' }
                        ]}>
                          {label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <TouchableOpacity style={{paddingVertical:16,flexDirection:'row',alignItems:'center',gap:10}} onPress={togglePrivacy}>
                  {hidden?<EyeOff color={colors.accent}/>:<Eye color={colors.accent}/>}
                  <Text style={{color:colors.text,fontSize:16}}>{hidden?'Show amounts':'Hide amounts'}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={{paddingVertical:14,flexDirection:'row',alignItems:'center',gap:10}} onPress={()=>{setShowAttachMenu(false);setPicker(true)}}>
                  <Volume2 color={colors.accent}/><Text style={{color:colors.text,fontSize:16}}>Assistant · {VOICE_PERSONAS[voicePersona].name}</Text>
                </TouchableOpacity>

                {/* 4. Autonomous AI Modes & Controls */}
                <Text style={[chatStyles.sheetSectionLabel, { color: colors.muted, marginTop: 18 }]}>Autonomous CFO Controls</Text>
                <View style={[chatStyles.toolGroupCard, { backgroundColor: isDark ? '#141a16' : '#f9fbf9', borderColor: colors.border }]}>
                  {/* Auto-Pilot Toggle */}
                  <View style={chatStyles.toolControlRow}>
                    <View style={chatStyles.toolControlLeft}>
                      <View style={[chatStyles.toolControlBadge, { backgroundColor: isDark ? 'rgba(74, 222, 128, 0.15)' : 'rgba(13, 99, 27, 0.1)' }]}>
                        <Zap size={16} color={colors.accent} />
                      </View>
                      <View style={{ flex: 1, marginRight: 12 }}>
                        <Text style={[chatStyles.toolControlTitle, { color: colors.text }]}>⚡ Auto-Pilot Execution</Text>
                        <Text style={[chatStyles.toolControlDesc, { color: colors.muted }]}>
                          Save transactions automatically. Turn off to review proposed transactions in chat.
                        </Text>
                      </View>
                    </View>
                    <Switch
                      value={autoPilot}
                      onValueChange={handleToggleAutoPilot}
                      trackColor={{ false: isDark ? '#333' : '#d1d5db', true: colors.accent }}
                      thumbColor="#ffffff"
                    />
                  </View>

                  <View style={[chatStyles.toolCardDivider, { backgroundColor: colors.border }]} />

                  {/* Deep Financial Audit Toggle */}
                  <View style={chatStyles.toolControlRow}>
                    <View style={chatStyles.toolControlLeft}>
                      <View style={[chatStyles.toolControlBadge, { backgroundColor: isDark ? 'rgba(168, 85, 247, 0.15)' : 'rgba(147, 51, 234, 0.1)' }]}>
                        <Sparkles size={16} color={colors.accent} />
                      </View>
                      <View style={{ flex: 1, marginRight: 12 }}>
                        <Text style={[chatStyles.toolControlTitle, { color: colors.text }]}>🧠 Deep Financial Audit</Text>
                        <Text style={[chatStyles.toolControlDesc, { color: colors.muted }]}>
                          CFO-grade deep diagnosis: velocity burn rates, spending anomalies & local cost-cutting tips.
                        </Text>
                      </View>
                    </View>
                    <Switch
                      value={deepAudit}
                      onValueChange={handleToggleDeepAudit}
                      trackColor={{ false: isDark ? '#333' : '#d1d5db', true: '#a855f7' }}
                      thumbColor="#ffffff"
                    />
                  </View>

                  <View style={[chatStyles.toolCardDivider, { backgroundColor: colors.border }]} />

                  {/* Auto-Speak Responses */}
                  <View style={chatStyles.toolControlRow}>
                    <View style={chatStyles.toolControlLeft}>
                      <View style={[chatStyles.toolControlBadge, { backgroundColor: isDark ? 'rgba(56, 189, 248, 0.15)' : 'rgba(2, 132, 199, 0.1)' }]}>
                        <AudioLines size={16} color="#38bdf8" />
                      </View>
                      <View style={{ flex: 1, marginRight: 12 }}>
                        <Text style={[chatStyles.toolControlTitle, { color: colors.text }]}>🔊 Auto-Speak Responses</Text>
                        <Text style={[chatStyles.toolControlDesc, { color: colors.muted }]}>
                          Reads text responses aloud automatically in natural Ghanaian voice.
                        </Text>
                      </View>
                    </View>
                    <Switch
                      value={autoSpeak}
                      onValueChange={handleToggleAutoSpeak}
                      trackColor={{ false: isDark ? '#333' : '#d1d5db', true: '#38bdf8' }}
                      thumbColor="#ffffff"
                    />
                  </View>
                </View>

                {/* 4. Action Shortcuts */}
                {supportType !== 'auth' && (
                  <View style={{ marginTop: 18 }}>
                    <Text style={[chatStyles.sheetSectionLabel, { color: colors.muted }]}>Quick Shortcuts</Text>
                    {['Paste MoMo SMS to Auto-Log', 'Check for problems', 'Help Guides (Offline)'].map((prompt) => (
                      <TouchableOpacity key={prompt} onPress={() => { setShowAttachMenu(false); handleQuickPrompt(prompt); }} style={chatStyles.toolRow} accessibilityRole="button">
                        <Text style={{ color: colors.text, fontSize: 14, flexShrink: 1 }}>{prompt}</Text>
                        <ArrowUpRight size={16} color={colors.muted} />
                      </TouchableOpacity>
                    ))}
                  </View>
                )}
                </>}
              </ScrollView>
            </View>
          </View>
        </Modal>

        {/* Chat history sidebar */}
        <Modal
          visible={showHistoryModal}
          transparent
          animationType="fade"
          onRequestClose={() => setShowHistoryModal(false)}
        >
          <View style={chatStyles.historyBackdrop}>
            <TouchableOpacity
              style={StyleSheet.absoluteFill}
              activeOpacity={1}
              onPress={() => setShowHistoryModal(false)}
              accessibilityRole="button"
              accessibilityLabel="Dismiss chat history"
            />
            <KeyboardAvoidingView
              behavior={Platform.OS === 'ios' ? 'padding' : undefined}
              style={[chatStyles.historySidebar, {
                backgroundColor: colors.surface,
                paddingTop: Math.max(insets.top, 12),
                paddingBottom: Math.max(insets.bottom, 16),
              }]}
            >
              <View style={chatStyles.historyHeader}>
                <Text style={[chatStyles.headerTitle, { color: colors.text, flex: 1 }]} numberOfLines={1}>CediSmart AI</Text>
                <TouchableOpacity
                  onPress={() => setShowHistoryModal(false)}
                  style={chatStyles.iconButton}
                  accessibilityRole="button"
                  accessibilityLabel="Close chat history"
                >
                  <PanelLeft size={21} color={colors.muted} strokeWidth={1.7} />
                </TouchableOpacity>
              </View>

              <TouchableOpacity
                onPress={handleNewChat}
                style={[chatStyles.historyNewChat, { backgroundColor: colors.userBubble }]}
                accessibilityRole="button"
                accessibilityLabel="Start a new chat from history"
              >
                <Edit3 size={19} color={colors.accent} strokeWidth={1.7} />
                <Text style={{ color: colors.text, fontSize: 15, fontWeight: '500' }}>New chat</Text>
              </TouchableOpacity>

              <View style={[chatStyles.historySearch, { borderColor: colors.border }]}>
                <Search size={17} color={colors.muted} />
                <TextInput
                  value={historySearch}
                  onChangeText={setHistorySearch}
                  placeholder="Search chats"
                  placeholderTextColor={colors.muted}
                  style={[chatStyles.historySearchInput, { color: colors.text }]}
                  accessibilityLabel="Search chat history"
                  autoCorrect={false}
                  returnKeyType="search"
                />
                {!!historySearch && (
                  <TouchableOpacity onPress={() => setHistorySearch('')} style={chatStyles.iconButton} accessibilityRole="button" accessibilityLabel="Clear chat search">
                    <X size={16} color={colors.muted} />
                  </TouchableOpacity>
                )}
              </View>

              <Text style={[chatStyles.historyLabel, { color: colors.muted }]}>{owner ? (cloud.isError || syncFailed ? 'Saved locally · sync pending' : 'Synced chats · text only') : 'Your chats'}</Text>
              <ScrollView
                style={chatStyles.screen}
                contentContainerStyle={{ paddingBottom: 16 }}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
              >
                {historySessions.length === 0 ? (
                  <View style={chatStyles.historyEmpty}>
                    <MessageSquare size={24} color={colors.muted} strokeWidth={1.5} />
                    <Text style={{ color: colors.text, fontSize: 14, fontWeight: '500', textAlign: 'center' }}>
                      {historySearch.trim() ? 'No matching chats' : 'No conversations yet'}
                    </Text>
                    <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 20, textAlign: 'center' }}>
                      {historySearch.trim() ? 'Try a different chat title.' : 'Start a chat and find it here later.'}
                    </Text>
                  </View>
                ) : historySessions.map((session) => {
                  const isActive = session.id === activeSessionId;
                  if (renaming?.id === session.id && !hidden) return <View key={session.id} style={chatStyles.historyRow}>
                    <TextInput autoFocus accessibilityLabel="Conversation title" maxLength={64} style={{flex:1,color:colors.text}} value={renaming.title}
                      onChangeText={title=>rename({id:session.id,title})}/>
                    <TouchableOpacity accessibilityLabel="Save title" style={chatStyles.iconButton} onPress={()=>{
                      const title=renaming.title.trim();
                      if(title)setSessions(prev=>prev.map(item=>item.id===session.id?{...item,title}:item));
                      rename(null);
                    }}><Check color={colors.accent} size={20}/></TouchableOpacity>
                    <TouchableOpacity accessibilityLabel="Cancel rename" style={chatStyles.iconButton} onPress={()=>rename(null)}><X color={colors.muted} size={20}/></TouchableOpacity>
                  </View>;
                  return (
                    <View key={session.id} style={[chatStyles.historyRow, { backgroundColor: isActive ? colors.userBubble : 'transparent' }]}>
                      <TouchableOpacity
                        onPress={() => handleSelectSession(session)}
                        style={chatStyles.historyConversation}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isActive }}
                        accessibilityLabel={display(session.title || 'Conversation')}
                      >
                        <Text numberOfLines={1} style={{ color: colors.text, fontSize: 14, fontWeight: isActive ? '600' : '400' }}>
                          {display(session.title || 'Conversation')}
                        </Text>
                        <Text style={{ color: colors.muted, fontSize: 11, marginTop: 5 }}>
                          {new Date(session.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                        </Text>
                      </TouchableOpacity>
                      {!hidden&&<TouchableOpacity style={chatStyles.iconButton} accessibilityRole="button" accessibilityLabel="Rename conversation"
                        onPress={()=>rename({id:session.id,title:session.title})}><Edit3 color={colors.muted} size={16}/></TouchableOpacity>}
                      <TouchableOpacity style={chatStyles.iconButton} accessibilityRole="button"
                        accessibilityLabel={session.pinned ? 'Unpin conversation' : 'Pin conversation'}
                        onPress={() => {
                          Haptics.selectionAsync().catch(() => {});
                          pushEdit(session.id, { pinned: !session.pinned, messages: transcript(session.messages) });
                          setSessions(items => items.map(item => item.id === session.id ? { ...item, pinned: !item.pinned } : item));
                        }}>
                        {session.pinned ? <PinOff size={18} color={colors.accent} /> : <Pin size={18} color={colors.muted} />}
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => handleDeleteSession(session.id)}
                        style={chatStyles.iconButton}
                        accessibilityRole="button"
                        accessibilityLabel={`Delete conversation: ${display(session.title || 'Conversation')}`}
                      >
                        <Trash2 size={15} color={colors.muted} strokeWidth={1.6} />
                      </TouchableOpacity>
                    </View>
                  );
                })}
              </ScrollView>

              <TouchableOpacity
                onPress={() => {
                  setShowHistoryModal(false);
                  runSelfHealDoctor();
                }}
                disabled={isRunningDoctor}
                style={[chatStyles.historyFooter, { borderTopColor: colors.border }]}
                accessibilityRole="button"
                accessibilityLabel="Run Diagnostics"
                accessibilityState={{ disabled: isRunningDoctor }}
              >
                {isRunningDoctor ? <ActivityIndicator size="small" color={colors.accent} /> : <Stethoscope size={18} color={colors.accent} />}
                <Text style={{ color: colors.text, fontSize: 14 }}>Diagnostics</Text>
              </TouchableOpacity>
            </KeyboardAvoidingView>
          </View>
        </Modal>

        {/* Offline Help Guides Modal */}
        <Modal
          visible={showOfflineGuides}
          transparent
          animationType="slide"
          onRequestClose={() => setShowOfflineGuides(false)}
        >
          <View className="flex-1 justify-end bg-black/60">
            <View style={[chatStyles.sheet, { backgroundColor: colors.surface, maxHeight: '85%', paddingBottom: Math.max(insets.bottom, 24) }]}>

              <View className="flex-row justify-between items-center mb-4">
                <View className="flex-row items-center">
                  <BookOpen size={20} color={isDark ? '#4ade80' : '#0d631b'} />
                  <Text className={`font-headline font-bold text-lg ml-2 ${isDark ? 'text-white' : 'text-charcoal'}`}>
                    CediSmart Quick Guides
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setShowOfflineGuides(false)} style={chatStyles.iconButton} accessibilityRole="button" accessibilityLabel="Close help guides">
                  <X size={20} color={isDark ? '#9ca3af' : '#6b7280'} />
                </TouchableOpacity>
              </View>
              <ScrollView style={{ maxHeight: 380 }} showsVerticalScrollIndicator={false}>
                {OFFLINE_HELP_GUIDES.map((guide, idx) => (
                  <View
                    key={idx}
                    className={`p-4 rounded-2xl mb-3 border ${
                      isDark ? 'bg-white/5 border-white/10' : 'bg-black/5 border-black/5'
                    }`}
                  >
                    <Text className={`font-headline font-bold text-sm mb-1 ${isDark ? 'text-white' : 'text-charcoal'}`}>
                      {guide.title}
                    </Text>
                    <Text className={`font-body text-xs leading-relaxed ${isDark ? 'text-gray-300' : 'text-gray-600'}`}>
                      {guide.summary}
                    </Text>
                  </View>
                ))}
              </ScrollView>
            </View>
          </View>
        </Modal>

      </View>
    </Modal>
    {showVoiceModal && <VoiceSupportModal
          visible
          quiet={quiet}
          onQuiet={setQuiet}
          hideAmounts={hidden}
          onPrivacy={togglePrivacy}
          voicePersona={voicePersona}
          onPersona={handleSelectPersona}
          language={language}
          autoPilot={autoPilot}
          deepAudit={deepAudit}
          supportType={supportType}
          onClose={call => {
            voiceOpen.current = false;
            setShowVoiceModal(false);
            if(call?.ids.length) {
              isNearBottom.current=true;
              setMessages(prev=>[...prev,{id:'call_'+call.since, role:'model',content:'Call ended',call}]);
            }
          }}
          messages={messages}
          onUpdateMessage={updated => {
            if (!mounted.current) return;
            setMessages(prev => prev.map(m => m.id === updated.id ? { ...m, ...updated } : m));
          }}
          onAddMessage={(newMsg) => {
            if(newMsg.role==='user')newMsg={...newMsg,assistantReaction:assistantReaction(newMsg.content,voicePersona)};
            if (newMsg.role === 'model') {
              if (newMsg.content.includes('[ESCALATE_REQUIRED]')) setShowEscalate(true);
              const { cleanText, actions } = extractActionsAndCleanText(newMsg.content.replace('[ESCALATE_REQUIRED]', ''));
              newMsg = { ...newMsg, content: cleanText, actions };
            }
            setMessages((prev) => {
              if (prev.some((m) => m.id === newMsg.id)) return prev;
              return [...prev, prepareMessage(newMsg)];
            });
          }}
          userName={userName}
          phone={phone}
          initialContext={screenContext}
        />}
    </>
  );
};


const chatStyles = StyleSheet.create({
  screen: { flex: 1 },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 18, fontWeight: '600', letterSpacing: -0.4 },
  day: { textAlign: 'center', fontSize: 12, fontWeight: '500', marginBottom: 18 },
  details: { gap: 10, marginVertical: 15 },
  detailRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  detailValue: { flex: 1, textAlign: 'right', fontWeight: '500', fontSize: 14 },
  saveButton: { flexDirection: 'row', gap: 6, backgroundColor: '#0d631b', borderRadius: 24, paddingHorizontal: 8 },
  conversation: { flexGrow: 1, width: '100%', maxWidth: 760, alignSelf: 'center', paddingHorizontal: 20, paddingTop: 20, paddingBottom: 16 },
  welcomeConversation: { justifyContent: 'center' },
  welcome: { paddingVertical: 8, alignItems: 'center' },
  eyebrow: { fontSize: 14, fontWeight: '500', marginBottom: 10 },
  welcomeTitle: { fontSize: 25, lineHeight: 31, fontWeight: '600', letterSpacing: -0.8, textAlign: 'center', maxWidth: 340 },
  welcomeSubtitle: { fontSize: 14, lineHeight: 21, textAlign: 'center', maxWidth: 300, marginTop: 12 },
  capsuleContainer: { width: '100%', maxWidth: 380, marginTop: 22, gap: 9 },
  morePrompts: { flexDirection: 'row', alignSelf: 'center', alignItems: 'center', gap: 4, minHeight: 44 },
  capsulePill: { flexDirection: 'row', alignItems: 'center', minHeight: 48, paddingVertical: 10, borderRadius: 24, borderWidth: 1, paddingHorizontal: 16, gap: 10 },
  capsuleText: { fontSize: 14, lineHeight: 20, fontWeight: '500', flexShrink: 1 },
  messageGroup: { marginBottom: 16 },
  messageText: { fontSize: 16, lineHeight: 25 },
  userMessage: { alignSelf: 'flex-end', maxWidth: '86%', alignItems: 'flex-end' },
  userBubble: { borderRadius: 23, paddingHorizontal: 16, paddingVertical: 12 },
  messageImage: { width: 190, maxWidth: '100%', height: 140, borderRadius: 14, marginBottom: 10 },
  deliveryStatus: { fontSize: 11, marginTop: 6, marginRight: 4 },
  retryButton: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6 },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  actionChip: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10, minHeight: 44, maxWidth: '100%' },
  scrollButton: { position: 'absolute', bottom: 12, alignSelf: 'center', width: 44, height: 44, borderRadius: 22, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  quotedText: { color: '#c3f7db', borderLeftWidth: 2, borderLeftColor: '#a9ebd0', paddingLeft: 9, marginBottom: 8, fontSize: 13 },
  quoteBar: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingLeft: 14, borderRadius: 16, marginBottom: 6 },
  stopReply: { flexDirection: 'row', gap: 8, minHeight: 44, alignItems: 'center', justifyContent: 'center', alignSelf: 'center', backgroundColor: '#0d631b', paddingHorizontal: 18, borderRadius: 24, marginBottom: 8, elevation: 4 },
  composerArea: { paddingHorizontal: 12, paddingTop: 8 },
  composer: { width: '100%', maxWidth: 736, alignSelf: 'center', gap: 8 },
  input: { flex: 1, minWidth: 0, lineHeight: 22, minHeight: 50, maxHeight: 120, paddingRight: 4, paddingVertical: 12, fontSize: 17 },
  composerToolbar: { flexDirection: 'row', alignItems: 'flex-end', gap: 10 },
  textField: { flex: 1, flexDirection: 'row', alignItems: 'center', paddingLeft: 4, borderWidth: 1, borderRadius: 26 },
  attachmentPreview: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 10, paddingTop: 8 },
  attachmentThumbnail: { width: 52, height: 52, borderRadius: 12 },
  historyBackdrop: { flex: 1, flexDirection: 'row', backgroundColor: 'rgba(0,0,0,0.45)' },
  historySidebar: { width: '86%', maxWidth: 360, height: '100%', paddingHorizontal: 16, borderTopRightRadius: 24, borderBottomRightRadius: 24 },
  historyHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 16, paddingLeft: 8 },
  historyNewChat: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, borderRadius: 14, marginBottom: 16 },
  historySearch: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 14, paddingLeft: 14, minHeight: 46 },
  historySearchInput: { flex: 1, fontSize: 14, paddingHorizontal: 10, paddingVertical: 12 },
  historyLabel: { fontSize: 12, fontWeight: '500', marginTop: 26, marginBottom: 12, paddingHorizontal: 12 },
  historyEmpty: { paddingHorizontal: 12, paddingVertical: 32, alignItems: 'center', gap: 10 },
  historyRow: { flexDirection: 'row', alignItems: 'center', borderRadius: 12, marginBottom: 4 },
  historyConversation: { flex: 1, paddingHorizontal: 12, paddingVertical: 13, minHeight: 56 },
  historyFooter: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, borderTopWidth: 1, paddingHorizontal: 12, marginTop: 8 },
  sheetBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' },
  sheet: { padding: 20, borderTopLeftRadius: 28, borderTopRightRadius: 28 },
  sheetHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  sheetTitle: { fontSize: 18, fontWeight: '600', flexShrink: 1 },
  attachmentOptions: { flexDirection: 'row', gap: 12 },
  attachmentOption: { flex: 1, borderWidth: 1, borderRadius: 18, alignItems: 'center', paddingVertical: 18, gap: 10 },
  toolRow: { minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  activeModesBar: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 4, marginBottom: 8 },
  modeBadge: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12, borderWidth: 1 },
  modeBadgeText: { fontSize: 11, fontWeight: '600' },
  interactiveCard: { borderRadius: 20, borderWidth: 1, padding: 16, marginTop: 12, marginBottom: 8 },
  cardBadgeRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 4 },
  cardBadgePill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10 },
  cardBadgeText: { fontSize: 12, fontWeight: '700' },
  cardAmount: { fontSize: 30, fontWeight: '600', marginVertical: 6, letterSpacing: -0.5 },
  cardDetails: { marginBottom: 14, gap: 4 },
  cardDetailText: { fontSize: 13, lineHeight: 19 },
  cardSavedBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 12 },
  cardSavedText: { fontSize: 13, fontWeight: '600' },
  cardButtonRow: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  cardPrimaryBtn: { flex: 1, minHeight: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  cardPrimaryBtnText: { color: '#ffffff', fontSize: 14, fontWeight: '700' },
  cardSecondaryBtn: { minHeight: 44, paddingHorizontal: 16, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6 },
  cardSecondaryBtnText: { fontSize: 13, fontWeight: '600' },
  cardUndoBtn: { minHeight: 42, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', paddingHorizontal: 12 },
  cardUndoBtnText: { fontSize: 13, fontWeight: '600' },
  multiCardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14, marginBottom: 6, paddingHorizontal: 4 },
  multiCardTitle: { fontSize: 14, fontWeight: '700' },
  confirmAllBtn: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  confirmAllBtnText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
  sheetSectionLabel: { fontSize: 12, fontWeight: '600', letterSpacing: 0.4, textTransform: 'uppercase', marginBottom: 10 },
  segmentedPillContainer: { flexDirection: 'row', borderRadius: 14, borderWidth: 1, padding: 4, gap: 6 },
  segmentedPillItem: { flex: 1, minHeight: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  segmentedPillText: { fontSize: 13 },
  toolGroupCard: { borderRadius: 18, borderWidth: 1, padding: 14 },
  toolControlRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 6 },
  toolControlLeft: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  toolControlBadge: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  toolControlTitle: { fontSize: 14, fontWeight: '700', marginBottom: 2 },
  toolControlDesc: { fontSize: 11, lineHeight: 16 },
  toolCardDivider: { height: StyleSheet.hairlineWidth, marginVertical: 10 },
});
