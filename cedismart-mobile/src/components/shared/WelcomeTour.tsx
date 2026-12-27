import React, { useEffect, useRef, useState } from 'react';
import { Animated, AppState, Easing, View, Text, Image, ScrollView, StatusBar, TouchableOpacity, useWindowDimensions, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ArrowLeft, ArrowRight, PieChart, Coffee, MessageSquareText, Moon, Sun, Wallet, Headphones, X, CheckCircle, Sparkles } from 'lucide-react-native';
import Constants from 'expo-constants';
import { LinearGradient } from 'expo-linear-gradient';
import * as Haptics from 'expo-haptics';
import { useThemeStore } from '../../stores/themeStore';
import { useAccessibilityPreferences } from '../../providers/AccessibilityPreferences';
import { ArticulatedMascot } from './ArticulatedMascot';
import { WELCOME_PAGE, tourPage } from '../../utils/onboarding';

const slides = [
  { eyebrow: '01 / YOUR MONEY', title: 'Know where your money goes.', detail: 'See your everyday spending, income and budgets in one clear place, in Ghana cedis.' },
  { eyebrow: '02 / YOUR WALLET', title: 'Less typing. More tracking.', detail: 'With your permission, CediSmart can log supported Mobile Money alerts and suggest useful categories you can review.' },
  { eyebrow: '03 / YOUR TEAM', title: 'Meet your finance team.', detail: 'Ask Akosua, Kwame or Esi a question about your money. Chat or talk to the team, whenever you need a hand.' },
] as const;

type Palette = { bg: string; fg: string; muted: string; surface: string; panel: string; edge: string; accent: string; tint: string };
const palette = (dark: boolean): Palette => dark
  ? { bg: '#07140f', fg: '#f2f9f2', muted: '#adbdaf', surface: '#163728', panel: '#10251b', edge: '#2b4937', accent: '#8ce2ac', tint: '#183d29' }
  : { bg: '#f7faf6', fg: '#14291e', muted: '#52685b', surface: '#ffffff', panel: '#e6f0e7', edge: '#d4e4d7', accent: '#116a3b', tint: '#dcefe0' };
const logo = require('../../../assets/android-icon-foreground.png');
const isBeta = Constants.expoConfig?.android?.package === 'com.cedismart.app.beta';

type Icon = typeof Wallet;
function useFloatingMotion(index: number, side: 'left'|'right') {
  const { reduceMotion } = useAccessibilityPreferences();
  const [active,setActive] = useState(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(()=>{
    const sub=AppState.addEventListener('change',value=>setActive(value==='active'));
    return ()=>sub.remove();
  },[]);
  useEffect(()=>{
    phase.setValue(0);
    if (reduceMotion || !active) return;
    const duration=2200+index*350;
    const animation=Animated.loop(Animated.sequence([
      Animated.timing(phase,{toValue: side==='left' ? 1 : -1,duration,easing:Easing.inOut(Easing.sin),useNativeDriver:true}),
      Animated.timing(phase,{toValue: side==='left' ? -1 : 1,duration:duration*2,easing:Easing.inOut(Easing.sin),useNativeDriver:true}),
      Animated.timing(phase,{toValue:0,duration,easing:Easing.inOut(Easing.sin),useNativeDriver:true}),
    ]));
    animation.start(); return ()=>{animation.stop();phase.setValue(0);};
  },[phase,index,side,active,reduceMotion]);
  return [{translateY:phase.interpolate({inputRange:[-1,1],outputRange:[-5,5]})},{translateX:phase.interpolate({inputRange:[-1,1],outputRange:[-4,4]})},{rotate:phase.interpolate({inputRange:[-1,1],outputRange:['-1.6deg','1.6deg']})}];
}
function FloatingPill({ Icon, title, detail, side, index, color, colors, children }: { Icon: Icon; title: string; detail: string; side: 'left'|'right'; index: number; color?: string; colors: Palette; children?: React.ReactNode }) {
  const transform = useFloatingMotion(index, side);
  return <Animated.View style={{alignSelf:side==='left'?'flex-start':'flex-end',width:'90%',borderRadius:22,backgroundColor:colors.surface,borderWidth:1,borderColor:colors.edge,padding:12,shadowColor:'#0e291a',shadowOpacity:.16,shadowOffset:{width:0,height:8},shadowRadius:14,elevation:5,transform}}>
    <View style={{flexDirection:'row',alignItems:'center',gap:10}}>
      <View style={{width:40,height:40,borderRadius:14,backgroundColor:colors.tint,alignItems:'center',justifyContent:'center'}}><Icon size={21} color={color||colors.accent}/></View>
      <View style={{flex:1}}><Text allowFontScaling={false} style={{color:colors.fg,fontSize:15,fontWeight:'800'}}>{title}</Text><Text allowFontScaling={false} style={{color:colors.muted,fontSize:12,lineHeight:18,marginTop:2}}>{detail}</Text></View>
    </View>{children}
  </Animated.View>;
}

function DemoArt({ index, colors, width, height, dark }: { index: number; colors: Palette; width: number; height: number; dark: boolean }) {
  const teamTransform=useFloatingMotion(1,'left');
  const inner=Math.min(width,400);
  const h=Math.min(410,Math.max(330,Math.round(height*.47)));
  const size=Math.min(82,Math.floor((inner*.76-8)/3));
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width:inner,height:h,justifyContent:'center',alignItems:'center' }}>
    <LinearGradient colors={dark?['#143528','#07140f']:['#ddeee0','#f7faf6']} style={StyleSheet.absoluteFill} start={{x:0.5,y:0}} end={{x:0.5,y:1}}/>
    <View style={{position:'absolute',top:8,bottom:12,width:'76%',borderRadius:36,borderWidth:2,borderColor:colors.edge,backgroundColor:colors.panel,shadowColor:'#183624',shadowOpacity:.14,shadowRadius:15,shadowOffset:{width:0,height:10},elevation:3,alignItems:'center'}}>
      <View style={{width:8,height:8,borderRadius:4,backgroundColor:colors.muted,marginTop:12}}/>
      <Text allowFontScaling={false} style={{color:colors.muted,fontWeight:'700',fontSize:10,letterSpacing:1.5,marginTop:9}}>CEDISMART</Text>
      <View style={{position:'absolute',bottom:10,width:54,height:4,borderRadius:3,backgroundColor:colors.muted,opacity:.45}}/>
    </View>
    <View style={{width:'100%',flex:1,paddingTop:36,paddingBottom:35,paddingHorizontal:5,justifyContent:'space-evenly',gap:8}}>
      {index===0 ? <>
        <FloatingPill Icon={Wallet} title="₵ 248.50" detail="Spent this month" side="right" index={0} colors={colors}/>
        <FloatingPill Icon={Coffee} title="Food & Chop" detail="₵ 18.00 · Expense" side="left" index={1} colors={colors}/>
        <FloatingPill Icon={PieChart} title="Food budget" detail="₵ 82 of ₵ 200 used" side="right" index={2} colors={colors}><View style={{height:5,borderRadius:3,backgroundColor:colors.tint,marginTop:9}}><View style={{width:'41%',height:5,borderRadius:3,backgroundColor:colors.accent}}/></View></FloatingPill>
      </> : index===1 ? <>
        <FloatingPill Icon={MessageSquareText} title="MoMo wallet alert" detail="Payment of ₵ 35.00" side="right" index={0} colors={colors}/>
        <FloatingPill Icon={Sparkles} title="Suggested category" detail="Groceries · Review anytime" side="left" index={1} colors={colors}/>
        <FloatingPill Icon={CheckCircle} title="Expense recorded" detail="₵ 35.00 · Wallet" side="right" index={2} colors={colors}/>
      </> : <>
        <FloatingPill Icon={MessageSquareText} title="How much did I spend?" detail="Ask your CediSmart AI team" side="right" index={0} colors={colors}/>
        <Animated.View style={{transform:teamTransform,alignSelf:'center',flexDirection:'row',alignItems:'center',justifyContent:'center',backgroundColor:colors.surface,borderRadius:22,borderWidth:1,borderColor:colors.edge,padding:7,shadowColor:'#0e291a',shadowOffset:{width:0,height:6},shadowOpacity:.12,shadowRadius:10,elevation:3}}>
          {(['akosua','kwame','esi'] as const).map((persona,i)=><View key={persona} style={{alignItems:'center',width:size}}><ArticulatedMascot persona={persona} size={size} motion="listening"/><Text allowFontScaling={false} style={{color:colors.fg,fontSize:11,fontWeight:'700'}}>{['Akosua','Kwame','Esi'][i]}</Text></View>)}
        </Animated.View>
        <FloatingPill Icon={Headphones} title="Talk to your team" detail="Voice call or chat" side="left" index={2} colors={colors}/>
      </>}
    </View>
    <Text allowFontScaling={false} style={{position:'absolute',bottom:16,color:colors.muted,fontSize:9,fontWeight:'700',letterSpacing:1}}>ILLUSTRATION</Text>
  </View>;
}

type Props = { page: number; onPage: (page: number) => void; onRegister: () => void; onLogin: () => void; onClose?: () => void };
export function WelcomeTour({ page, onPage, onRegister, onLogin, onClose }: Props) {
  const { theme, toggleTheme } = useThemeStore();
  const colors = palette(theme === 'dark');
  const { reduceMotion } = useAccessibilityPreferences();
  const { width, height, fontScale } = useWindowDimensions();
  const containerWidth = Math.min(width - 44, 440);
  const compact = height < 700 || fontScale > 1.2;
  const fade = useRef(new Animated.Value(1)).current;
  const shift = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    fade.stopAnimation(); shift.stopAnimation();
    if (reduceMotion) { fade.setValue(1); shift.setValue(0); return; }
    fade.setValue(0); shift.setValue(10);
    const animation = Animated.parallel([Animated.timing(fade,{toValue:1,duration:220,useNativeDriver:true}),Animated.timing(shift,{toValue:0,duration:260,useNativeDriver:true})]);
    animation.start(); return () => animation.stop();
  },[page,reduceMotion,fade,shift]);
  const go = (action: 'next' | 'back' | 'skip') => { Haptics.selectionAsync().catch(()=>{}); onPage(tourPage(page, action)); };
  const isWelcome = page === WELCOME_PAGE;
  const themeButton = <TouchableOpacity accessibilityRole="button" accessibilityLabel="Toggle theme" onPress={toggleTheme} style={[styles.iconButton,{borderColor:colors.edge,backgroundColor:colors.surface}]}>{theme === 'dark' ? <Sun size={21} color={colors.accent}/> : <Moon size={21} color={colors.fg}/>}</TouchableOpacity>;
  return <SafeAreaView style={{ flex:1,backgroundColor:colors.bg }}>
    <StatusBar barStyle={theme === 'dark' ? 'light-content' : 'dark-content'} />
    <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ flexGrow:1,alignItems:'center',paddingHorizontal:22,paddingTop:10,paddingBottom:18 }}>
      <View style={{ width:'100%',maxWidth:440,flex:1 }}>
        <View style={[styles.row,{minHeight:48}]}>
          {onClose ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close welcome tour preview" onPress={onClose} style={[styles.iconButton,{borderColor:colors.edge,backgroundColor:colors.surface}]}><X size={21} color={colors.fg}/></TouchableOpacity> : page > 0 && !isWelcome ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Previous introduction" onPress={()=>go('back')} style={[styles.iconButton,{borderColor:colors.edge,backgroundColor:colors.surface}]}><ArrowLeft size={21} color={colors.fg}/></TouchableOpacity> : <Text style={{color:colors.accent,fontSize:17,fontWeight:'800',letterSpacing:-.4}}>CediSmart</Text>}
          {onClose && <Text style={{color:colors.muted,fontWeight:'600',fontSize:12,flex:1,textAlign:'center'}}>WELCOME PREVIEW</Text>}
          {!isWelcome ? <TouchableOpacity accessibilityRole="button" onPress={()=>go('skip')} style={{minHeight:44,paddingHorizontal:17,justifyContent:'center',backgroundColor:colors.surface,borderColor:colors.edge,borderWidth:1,borderRadius:24}}><Text style={{color:colors.muted,fontSize:15,fontWeight:'700'}}>Skip</Text></TouchableOpacity> : themeButton}
        </View>
        <Animated.View style={{ flexGrow:1, justifyContent:'center', opacity:fade,transform:[{translateY:shift}],paddingVertical:compact?12:16 }}>
          {!isWelcome ? <>
            <View style={{alignItems:'center',marginBottom:compact?16:23}}><DemoArt index={page} colors={colors} width={containerWidth} height={height} dark={theme==='dark'}/></View>
            <Text style={[styles.eyebrow,{color:colors.accent}]}>{slides[page].eyebrow}</Text>
            <Text accessibilityRole="header" style={[styles.heading,{color:colors.fg,fontSize:compact?32:39}]}>{slides[page].title}</Text>
            <Text style={[styles.description,{color:colors.muted}]}>{slides[page].detail}</Text>
            {page===1 && <Text style={{color:colors.muted,fontSize:12,lineHeight:18,marginTop:9}}>{isBeta ? 'SMS auto-sync is disabled in this Beta.' : 'Available on supported Android builds. You choose whether to enable it.'}</Text>}
          </> : <>
            <View style={{alignItems:'center',marginTop:compact?0:8,marginBottom:compact?8:14}}><View style={{width:140,height:140,borderRadius:42,backgroundColor:colors.panel,borderWidth:1,borderColor:colors.edge,alignItems:'center',justifyContent:'center'}}><Image resizeMode="contain" source={logo} style={{width:194,height:194}} accessibilityLabel="CediSmart gold cedi symbol"/></View></View>
            <Text accessibilityRole="header" style={[styles.heading,{textAlign:'center',color:colors.fg,fontSize:compact?32:39}]}>Take control of your money.</Text>
            <Text style={[styles.description,{textAlign:'center',color:colors.muted,marginBottom:compact?18:24}]}>Your spending, wallets and budgets. All in one place.</Text>
            {[[Wallet,'Track your daily spending','See where your cedis go.'],[MessageSquareText,'Smarter wallet logging','Review your MoMo transactions.'],[Headphones,'Your AI finance team','Chat or call when you need help.']].map(([Icon,title,detail])=>{const Glyph=Icon as typeof Wallet;return <View key={String(title)} style={{flexDirection:'row',alignItems:'center',marginBottom:13,gap:12}}><View style={{width:43,height:43,borderRadius:15,backgroundColor:colors.tint,alignItems:'center',justifyContent:'center'}}><Glyph size={21} color={colors.accent}/></View><View style={{flex:1}}><Text style={{fontSize:15,fontWeight:'700',color:colors.fg}}>{String(title)}</Text><Text style={{fontSize:13,lineHeight:19,color:colors.muted,marginTop:1}}>{String(detail)}</Text></View></View>;})}
          </>}
        </Animated.View>
        {!isWelcome ? <View style={[styles.row,{minHeight:64,marginTop:4}]}><View accessibilityLabel={`Page ${page+1} of 3`} style={{flexDirection:'row',gap:7,alignItems:'center'}}>{slides.map((_,i)=><View key={i} style={{height:7,width:page===i?26:7,borderRadius:5,backgroundColor:page===i?colors.accent:colors.edge}}/>)}</View><TouchableOpacity accessibilityRole="button" accessibilityLabel={page===2?'Continue to welcome':'Next introduction'} onPress={()=>go('next')} style={{minWidth:60,height:60,paddingHorizontal:page===2?20:0,gap:9,borderRadius:30,backgroundColor:'#116a3b',flexDirection:'row',alignItems:'center',justifyContent:'center'}}>{page===2&&<Text style={{color:"white",fontSize:15,fontWeight:"800"}}>Get started</Text>}<ArrowRight size={page===2?22:28} color="#ffffff"/></TouchableOpacity></View> : <View>
          <TouchableOpacity accessibilityRole="button" onPress={onRegister} style={styles.primary}><Text style={{color:'white',fontSize:16,fontWeight:'800',flex:1,textAlign:'center'}}>Get started</Text><ArrowRight size={22} color="white"/></TouchableOpacity>
          <Text style={{color:colors.muted,fontSize:12,textAlign:'center',marginTop:8}}>Create your account with your Ghana mobile number.</Text>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Sign in to an existing account" onPress={onLogin} style={{minHeight:48,justifyContent:'center',alignItems:'center',paddingVertical:8}}><Text style={{color:colors.muted,fontSize:14,textAlign:'center'}}>Already have an account? <Text style={{fontWeight:'800',color:colors.accent}}>Sign in</Text></Text></TouchableOpacity>
          {onClose && <Text style={{fontSize:11,color:colors.muted,textAlign:'center'}}>Preview only. Buttons close the preview; no account changes.</Text>}
        </View>}
      </View>
    </ScrollView>
  </SafeAreaView>;
}
const styles=StyleSheet.create({row:{flexDirection:'row',alignItems:'center',justifyContent:'space-between'},art:{borderRadius:32,borderWidth:1,minHeight:273,overflow:'hidden'},demoLabel:{fontSize:10,fontWeight:'700',letterSpacing:1.2},eyebrow:{fontSize:11,fontWeight:'800',letterSpacing:1.8,marginBottom:8},heading:{fontWeight:'800',letterSpacing:-1.1,lineHeight:44},description:{fontSize:16,lineHeight:24,marginTop:12},iconButton:{width:46,height:46,borderRadius:23,borderWidth:1,alignItems:'center',justifyContent:'center'},primary:{minHeight:58,borderRadius:20,backgroundColor:'#116a3b',paddingHorizontal:18,paddingVertical:15,flexDirection:'row',alignItems:'center'}});
