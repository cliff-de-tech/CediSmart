import React, { useState, useRef, useEffect } from 'react';
import {
  AppState,
  View,
  Pressable,
  Text,
  Animated,
  Share,
  Clipboard,
  ScrollView,
  Alert,
  StyleSheet,
  ActivityIndicator,
  AccessibilityInfo,
} from 'react-native';
import { useAudioStream, requestRecordingPermissionsAsync, setAudioModeAsync } from 'expo-audio';
import { Phone, Square, X, Plus } from 'lucide-react-native';
import { VoiceCapture } from '../../services/voiceCapture';
import apiClient from '../../api/client';
import { voiceText } from '../../services/supportUi';
import { durationLabel, VOICE_PERSONAS } from '../../services/assistant';
import { Palette, circle, lift, centered } from './AssistantKit';
import type { Message } from './SupportModal';

export function Typing({ colors: c }: { colors: Palette }) {
  const position = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    let active = true;
    const loop = Animated.loop(
      Animated.timing(position, { toValue: 4, duration: 1150, isInteraction: false, useNativeDriver: true }),
    );
    AccessibilityInfo.isReduceMotionEnabled?.().then((reduce) => {
      if (active && !reduce) loop.start();
    });
    return () => {
      active = false;
      loop.stop();
    };
  }, []);
  return (
    <View
      accessible
      accessibilityLabel="Thinking"
      style={{
        flexDirection: 'row',
        gap: 6,
        alignSelf: 'flex-start',
        padding: 18,
        borderRadius: 24,
        backgroundColor: c.bubble,
      }}
    >
      {[1, 2, 3].map((i) => (
        <Animated.View
          key={i}
          style={{
            ...circle(9, c.muted),
            opacity: position.interpolate({
              inputRange: [i - 1, i, i + 1],
              outputRange: [0.4, 1, 0.4],
              extrapolate: 'clamp',
            }),
          }}
        />
      ))}
    </View>
  );
}

export function Reaction({
  message: m,
  colors: c,
  open,
}: {
  message: Message;
  colors: Palette;
  open: () => void;
}) {
  if (!m.reaction && !m.assistantReaction) return null;
  return (
    <Pressable
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={
        'Reactions. ' +
        (m.assistantReaction ? 'Assistant ' + m.assistantReaction : '') +
        (m.reaction ? ' You ' + m.reaction : '')
      }
      onPress={open}
      style={{
        ...lift,
        position: 'absolute',
        top: -12,
        ...(m.role === 'user' ? { left: -7 } : { right: -7 }),
        paddingHorizontal: 8,
        paddingVertical: 3,
        backgroundColor: c.surface,
        borderRadius: 20,
        borderWidth: 1,
        borderColor: c.border,
      }}
    >
      <Text style={{ fontSize: 16 }}>
        {m.assistantReaction}
        {m.reaction}
      </Text>
    </Pressable>
  );
}

type MenuProps = {
  colors: Palette;
  message: Message;
  hidden: boolean;
  close: () => void;
  react: (emoji: string) => void;
  reply: () => void;
  edit: () => void;
  copy: () => void;
  speak?: () => void;
  playing: boolean;
};
export function MessageMenu({
  colors: c,
  message: m,
  hidden,
  close,
  react,
  reply,
  edit,
  copy,
  speak,
  playing,
}: MenuProps) {
  const [more, expand] = useState(false);
  const text = m.role === 'user' ? m.content : voiceText(m.content);
  const button = (title: string, action: () => void) => (
    <Pressable
      accessibilityRole="button"
      style={{ ...centered, minHeight: 44 }}
      onPress={() => {
        close();
        action();
      }}
    >
      <Text style={{ fontSize: 16, color: c.text }}>{title}</Text>
    </Pressable>
  );
  return (
    <View
      accessibilityViewIsModal
      style={[StyleSheet.absoluteFill, centered, { backgroundColor: '#0000004a' }]}
    >
      <Pressable accessibilityLabel="Close message menu" onPress={close} style={StyleSheet.absoluteFill} />
      <View
        style={{
          ...lift,
          width: '95%',
          maxWidth: 336,
          maxHeight: '85%',
          backgroundColor: c.surface,
          borderRadius: 28,
          padding: 8,
        }}
      >
        <ScrollView>
          {!hidden && !!text && (
            <Text numberOfLines={2} style={{ margin: 12, color: c.muted, lineHeight: 20 }}>
              {text}
            </Text>
          )}
          <View
            style={{ flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', marginVertical: 6 }}
          >
            {(more
              ? [
                  '👍',
                  '❤️',
                  '😂',
                  '😮',
                  '😢',
                  '🙏',
                  '🔥',
                  '🎉',
                  '👏',
                  '💚',
                  '🙌',
                  '😊',
                  '💯',
                  '🤔',
                  '👎',
                  '👌',
                  '😅',
                  '🤝',
                ]
              : ['👍', '❤️', '😂', '😮', '😢', '🙏']
            ).map((emoji) => (
              <Pressable
                key={emoji}
                accessibilityRole="button"
                accessibilityState={{ selected: emoji === m.reaction }}
                accessibilityLabel={'React ' + emoji}
                onPress={() => react(emoji)}
                style={circle(44, emoji === m.reaction ? c.userBubble : 'transparent')}
              >
                <Text style={{ fontSize: 23 }}>{emoji}</Text>
              </Pressable>
            ))}
            {!more && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="More reactions"
                onPress={() => expand(true)}
                style={circle(44, c.bubble)}
              >
                <Plus color={c.text} size={18} />
              </Pressable>
            )}
          </View>
          <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.border }} />
          {!!m.reaction && button('Remove reaction', () => react(''))}
          {!!text && button('Reply', reply)}
          {!hidden && !!text && (
            <>
              {button('Copy', () => {
                Clipboard.setString(text);
                copy();
              })}
              {button(
                'Share',
                () => void Share.share({ message: text }).catch(() => Alert.alert('Sharing unavailable')),
              )}
              {m.role === 'user'
                ? button('Edit as new message', edit)
                : speak && button(playing ? 'Stop reading' : 'Read aloud', speak)}
            </>
          )}
        </ScrollView>
      </View>
    </View>
  );
}

export function CallSummary({
  call,
  colors: c,
  turns,
  display,
  again,
}: {
  call: NonNullable<Message['call']>;
  colors: Palette;
  turns: Message[];
  display: (s: string) => string;
  again: () => void;
}) {
  const [open, toggle] = useState(false);
  const lines = turns.filter((m) => call.ids.includes(m.id));
  const topic = lines.find((m) => m.role === 'user')?.content;
  return (
    <View style={{ backgroundColor: c.bubble, borderRadius: 24, padding: 16, gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: c.text, fontSize: 16, fontWeight: '600' }}>
            Call with {VOICE_PERSONAS[call.persona].name}
          </Text>
          <Text style={{ color: c.muted, marginTop: 4 }}>
            {new Date(call.since).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} ·{' '}
            {durationLabel(call.seconds)}
          </Text>
        </View>
        <Pressable
          onPress={again}
          accessibilityRole="button"
          accessibilityLabel="Call again"
          style={circle(44, c.userBubble)}
        >
          <Phone size={20} color={c.accent} />
        </Pressable>
      </View>
      {!!topic && !open && (
        <Text numberOfLines={2} style={{ color: c.muted }}>
          {display(topic)}
        </Text>
      )}
      {open &&
        lines.map((m) => (
          <Text key={m.id} style={{ color: c.text, lineHeight: 21 }}>
            {m.role === 'user' ? 'You' : 'Assistant'} · {display(voiceText(m.content))}
          </Text>
        ))}
      {!!lines.length && (
        <Pressable
          accessibilityRole="button"
          onPress={() => toggle(!open)}
          hitSlop={8}
          style={{ paddingVertical: 6 }}
        >
          <Text style={{ color: c.accent, fontWeight: '600' }}>
            {open ? 'Hide transcript' : 'View transcript'}
          </Text>
        </Pressable>
      )}
    </View>
  );
}

// Dictation uses the read-only caption endpoint. Review the draft before sending.
export function Dictation({ colors: c, finish }: { colors: Palette; finish: (text?: string) => void }) {
  const clip = useRef(new VoiceCapture());
  const controller = useRef(new AbortController()).current;
  const started = useRef(false);
  const [busy, setBusy] = useState(false);
  const { stream } = useAudioStream({
    sampleRate: 16000,
    channels: 1,
    encoding: 'float32',
    onBuffer: (buffer) => {
      if (!started.current) return;
      try {
        const vad = clip.current.append(buffer);
        if (vad.shouldSend || vad.durationMillis >= 7500) void stop();
      } catch {
        fail('Could not read the microphone.');
      }
    },
  });
  const release = () => {
    started.current = false;
    try {
      stream.stop();
    } catch {}
    void setAudioModeAsync({ allowsRecording: false }).catch(() => {});
  };
  const fail = (error: string) => {
    if (!controller.signal.aborted) {
      release();
      finish();
      Alert.alert('Dictation', error);
    }
  };
  const stop = async () => {
    if (!started.current) return;
    release();
    setBusy(true);
    try {
      const res = await apiClient.post(
        '/support/voice/captions',
        { audio_base64: clip.current.toWavBase64(7.5) },
        { signal: controller.signal, timeout: 9000 },
      );
      if (controller.signal.aborted) return;
      const value = String(res.data?.transcript || '').trim();
      if (value) finish(value);
      else fail('No words detected. Try again.');
    } catch {
      fail('Could not transcribe. Check your connection and try again.');
    }
  };
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        controller.abort();
        release();
        finish();
      }
    });
    let timeout: ReturnType<typeof setTimeout>;
    void (async () => {
      try {
        const permission = await requestRecordingPermissionsAsync();
        if (controller.signal.aborted) return;
        if (!permission.granted) return fail('Enable microphone access in Settings.');
        await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        if (controller.signal.aborted) return;
        await stream.start();
        if (controller.signal.aborted) {
          release();
          return;
        }
        started.current = true;
        timeout = setTimeout(() => void stop(), 8500);
      } catch {
        fail('Could not start the microphone.');
      }
    })();
    return () => {
      controller.abort();
      clearTimeout(timeout);
      sub.remove();
      release();
    };
  }, []);
  return (
    <View
      style={{ ...centered, backgroundColor: c.surface, borderRadius: 28, flexDirection: 'row', padding: 5 }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Cancel dictation"
        onPress={() => finish()}
        style={circle(44, c.bubble)}
      >
        <X size={20} color={c.text} />
      </Pressable>
      <Text style={{ textAlign: 'center', flex: 1, color: c.text }}>
        {busy ? 'Transcribing…' : 'Listening…'}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Finish dictation"
        disabled={busy}
        onPress={stop}
        style={circle(44, c.outgoing)}
      >
        {busy ? <ActivityIndicator color="white" /> : <Square size={17} color="white" fill="white" />}
      </Pressable>
    </View>
  );
}
