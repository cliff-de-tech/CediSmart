import React from 'react';
import { View, Pressable, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Mic, MicOff, PhoneOff } from 'lucide-react-native';
import { create } from 'zustand';
import { VoicePersona, VOICE_PERSONAS } from '../../services/assistant';
import { Mascot, CallTimer, lift, circle } from '../shared/AssistantKit';

type Call = {
  persona: VoicePersona;
  since: number;
  muted: boolean;
  restore: () => void;
  end: () => void;
  toggle: () => void;
};
// The originating conversation owns the audio session. This bar has no microphone of its own.
export const useMiniCall = create<{ call: Call | null }>(() => ({ call: null }));
export function FloatingCallBar() {
  const call = useMiniCall((state) => state.call);
  const { top } = useSafeAreaInsets();
  if (!call) return null;
  const Icon = call.muted ? MicOff : Mic;
  return (
    <View
      style={{
        ...lift,
        position: 'absolute',
        top: top + 8,
        alignSelf: 'center',
        backgroundColor: '#113b20',
        borderRadius: 32,
        padding: 6,
        flexDirection: 'row',
        gap: 6,
        alignItems: 'center',
        zIndex: 100,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Return to call"
        onPress={call.restore}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 8 }}
      >
        <Mascot persona={call.persona} size={46} />
        <View>
          <Text style={{ fontWeight: '700', color: 'white' }}>{VOICE_PERSONAS[call.persona].name}</Text>
          <CallTimer since={call.since} color="#bcf5ca" />
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={call.muted ? 'Unmute' : 'Mute'}
        style={circle(44, '#ffffff22')}
        onPress={call.toggle}
      >
        <Icon size={21} color="white" />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="End call"
        style={circle(44, '#cf2937')}
        onPress={call.end}
      >
        <PhoneOff size={21} color="white" />
      </Pressable>
    </View>
  );
}
