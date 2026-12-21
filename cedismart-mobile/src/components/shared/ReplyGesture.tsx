import React, { useMemo, useRef } from 'react';
import { Animated, PanResponder, View } from 'react-native';
import { Reply } from 'lucide-react-native';

// Right swipe replies. Left swipe remains reserved for conversation history.
export function ReplyGesture({ onReply, children, disabled, color }: {
  onReply: () => void; children: React.ReactNode; disabled: boolean; color: string;
}) {
  const offset = useRef(new Animated.Value(0)).current;
  const action = useRef(onReply);
  action.current = onReply;
  const pan = useMemo(() => {
    const reset = () => Animated.spring(offset, {
      toValue: 0, useNativeDriver: true, speed: 24, bounciness: 3,
    }).start();
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, g) => !disabled && g.numberActiveTouches === 1 &&
        g.dx > 20 && g.dx > Math.abs(g.dy) * 1.8,
      onPanResponderMove: (_, g) => offset.setValue(Math.max(0, Math.min(g.dx, 68))),
      onPanResponderRelease: (_, g) => {
        reset();
        if (g.dx >= 54) action.current();
      },
      onPanResponderTerminate: reset,
    });
  }, [disabled, offset]);
  return <View {...pan.panHandlers}>
    <Animated.View pointerEvents="none" style={{ position: 'absolute', left: 8, top: 14,
      opacity: offset.interpolate({ inputRange: [0, 44], outputRange: [0, 1], extrapolate: 'clamp' }) }}>
      <Reply color={color} size={20} />
    </Animated.View>
    <Animated.View style={{ transform: [{ translateX: offset }] }}>{children}</Animated.View>
  </View>;
}
