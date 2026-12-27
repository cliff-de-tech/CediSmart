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
  { title: 'Know your spending.', detail: 'Every cedi, in one place.' },
  { title: 'Less typing. More tracking.', detail: 'Optional SMS sync for supported Android wallets.' },
  { title: 'Meet your finance team.', detail: 'Chat or call Akosua, Kwame or Esi.' },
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
  return [{translateY:phase.interpolate({inputRange:[-1,1],outputRange:[-10,10]})},{translateX:phase.interpolate({inputRange:[-1,1],outputRange:[-8,8]})},{rotate:phase.interpolate({inputRange:[-1,1],outputRange:['-2.7deg','2.7deg']})}];
}
function FloatingPill({ Icon, title, detail, side, index, color, colors, children }: { Icon: Icon; title: string; detail: string; side: 'left'|'right'; index: number; color?: string; colors: Palette; children?: React.ReactNode }) {
  const transform = useFloatingMotion(index, side);
  return <Animated.View style={{alignSelf:side==='left'?'flex-start':'flex-end',width:'94%',borderRadius:26,backgroundColor:colors.surface,borderWidth:1,borderColor:colors.edge,padding:14,shadowColor:'#0e291a',shadowOpacity:.22,shadowOffset:{width:0,height:12},shadowRadius:17,elevation:7,transform}}>
    <View style={{flexDirection:'row',alignItems:'center',gap:10}}>
      <View style={{width:46,height:46,borderRadius:17,backgroundColor:colors.tint,alignItems:'center',justifyContent:'center'}}><Icon size={23} color={color||colors.accent}/></View>
      <View style={{flex:1}}><Text allowFontScaling={false} style={{color:colors.fg,fontSize:17,fontWeight:'800'}}>{title}</Text><Text allowFontScaling={false} style={{color:colors.muted,fontSize:13,lineHeight:19,marginTop:2}}>{detail}</Text></View>
    </View>{children}
  </Animated.View>;
}

function DemoArt({ index, colors, width, height, dark }: { index: number; colors: Palette; width: number; height: number; dark: boolean }) {
  const teamTransform=useFloatingMotion(1,'left');
  const inner=Math.min(width,480);
  const h=Math.min(530,Math.max(390,Math.round(height * .60)));
  const size=Math.min(100,Math.floor((inner*.80-12)/3));
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width:inner,height:h,justifyContent:'center',alignItems:'center' }}>
    <LinearGradient colors={dark?['#143528','#07140f']:['#ddeee0','#f7faf6']} style={StyleSheet.absoluteFill} start={{x:0.5,y:0}} end={{x:0.5,y:1}}/>
    <View style={{position:'absolute',top:5,bottom:12,width:'76%',borderRadius:39,borderWidth:2,borderColor:colors.edge,backgroundColor:colors.panel,shadowColor:'#183624',shadowOpacity:.19,shadowRadius:21,shadowOffset:{width:0,height:12},elevation:4,alignItems:'center'}}>
      <View style={{width:8,height:8,borderRadius:4,backgroundColor:colors.muted,marginTop:12}}/>
      <Text allowFontScaling={false} style={{color:colors.muted,fontWeight:'700',fontSize:10,letterSpacing:1.5,marginTop:9}}>CEDISMART</Text>
      <View style={{position:'absolute',bottom:10,width:54,height:4,borderRadius:3,backgroundColor:colors.muted,opacity:.45}}/>
    </View>
    <View style={{width:'100%',flex:1,paddingTop:45,paddingBottom:43,paddingHorizontal:10,justifyContent:'space-evenly',gap:13}}>
      {index===0 ? <>
        <FloatingPill Icon={Wallet} title="₵ 248.50" detail="Spent this month" side="right" index={0} colors={colors}/>
        <FloatingPill Icon={Coffee} title="Food & Chop" detail="₵ 18.00 · Expense" side="left" index={1} colors={colors}/>
        <FloatingPill Icon={PieChart} title="Food budget" detail="₵ 82 of ₵ 200 used" side="right" index={2} colors={colors}><View style={{height:5,borderRadius:3,backgroundColor:colors.tint,marginTop:9}}><View style={{width:'41%',height:5,borderRadius:3,backgroundColor:colors.accent}}/></View></FloatingPill>
      </> : index===1 ? <>
        <FloatingPill Icon={MessageSquareText} title="MoMo wallet alert" detail="Payment of ₵ 35.00" side="right" index={0} colors={colors}/>
        <FloatingPill Icon={Sparkles} title="Groceries" detail="Suggested category" side="left" index={1} colors={colors}/>
        <FloatingPill Icon={CheckCircle} title="Expense recorded" detail="₵ 35.00 · Wallet" side="right" index={2} colors={colors}/>
      </> : <>
        <FloatingPill Icon={MessageSquareText} title="How much did I spend?" detail="Ask CediSmart AI" side="right" index={0} colors={colors}/>
        <Animated.View style={{transform:teamTransform,alignSelf:'center',flexDirection:'row',alignItems:'center',justifyContent:'center',backgroundColor:colors.surface,borderRadius:22,borderWidth:1,borderColor:colors.edge,padding:7,shadowColor:'#0e291a',shadowOffset:{width:0,height:6},shadowOpacity:.12,shadowRadius:10,elevation:3}}>
          {(['akosua','kwame','esi'] as const).map((persona,i)=><View key={persona} style={{alignItems:'center',width:size}}><ArticulatedMascot persona={persona} size={size} motion="listening"/><Text allowFontScaling={false} style={{color:colors.fg,fontSize:11,fontWeight:'700'}}>{['Akosua','Kwame','Esi'][i]}</Text></View>)}
        </Animated.View>
        <FloatingPill Icon={Headphones} title="Talk to your team" detail="Voice or chat" side="left" index={2} colors={colors}/>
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
  const artWidth = Math.min(width - 12, 468);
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
    {!isWelcome && <LinearGradient colors={theme==='dark'?['#163829',colors.bg]:['#dfeee3',colors.bg]} style={StyleSheet.absoluteFill} start={{x:0,y:0}} end={{x:0,y:.8}}/>}
    <View style={{width:'100%',maxWidth:480,alignSelf:'center',flex:1,paddingTop:8,paddingBottom:12}}>
        <View style={[styles.row,{minHeight:48,paddingHorizontal:24}]}>
          {onClose ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close welcome tour preview" onPress={onClose} style={[styles.iconButton,{borderColor:colors.edge,backgroundColor:colors.surface}]}><X size={21} color={colors.fg}/></TouchableOpacity> : page > 0 && !isWelcome ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Previous introduction" onPress={()=>go('back')} style={[styles.iconButton,{borderColor:colors.edge,backgroundColor:colors.surface}]}><ArrowLeft size={21} color={colors.fg}/></TouchableOpacity> : isWelcome ? <Text style={{color:colors.accent,fontSize:17,fontWeight:'800',letterSpacing:-.4}}>CediSmart</Text> : <View style={{width:44}}/>}
          {onClose && isWelcome && <Text style={{color:colors.muted,fontWeight:'600',fontSize:12,flex:1,textAlign:'center'}}>WELCOME PREVIEW</Text>}
          {!isWelcome ? <TouchableOpacity accessibilityRole="button" onPress={()=>go('skip')} style={{minHeight:48,paddingHorizontal:22,justifyContent:'center',backgroundColor:colors.surface,borderColor:colors.edge,borderWidth:1,borderRadius:26,shadowColor:'#153424',shadowOpacity:.12,shadowRadius:8,shadowOffset:{width:0,height:3},elevation:3}}><Text style={{color:colors.fg,fontSize:16,fontWeight:'800'}}>Skip</Text></TouchableOpacity> : themeButton}
        </View>
        <ScrollView style={{flex:1}} showsVerticalScrollIndicator={false} contentContainerStyle={{flexGrow:1,paddingHorizontal:24}}>
        <Animated.View style={{ flexGrow:1, justifyContent:isWelcome?'center':'space-between', opacity:fade,transform:[{translateY:shift}],paddingTop:isWelcome?16:4,paddingBottom:compact?8:14 }}>
          {!isWelcome ? <>
            <View style={{alignItems:'center',marginBottom:compact?12:18}}><DemoArt index={page} colors={colors} width={artWidth} height={compact?height*.84:height} dark={theme==='dark'}/></View>
            <View><Text accessibilityRole="header" style={[styles.heading,{color:colors.fg,fontSize:compact?36:44,lineHeight:compact?40:47,fontWeight:'900',letterSpacing:-1.5}]}>{slides[page].title}</Text>
            <Text style={[styles.description,{color:colors.muted,fontSize:compact?15:17,marginTop:8}]}>{page===1&&isBeta ? 'Optional SMS sync is disabled in this Beta.' : slides[page].detail}</Text></View>
          </> : <>
            <View style={{alignItems:'center',marginTop:compact?0:8,marginBottom:compact?8:14}}><View style={{width:140,height:140,borderRadius:42,backgroundColor:colors.panel,borderWidth:1,borderColor:colors.edge,alignItems:'center',justifyContent:'center'}}><Image resizeMode="contain" source={logo} style={{width:194,height:194}} accessibilityLabel="CediSmart gold cedi symbol"/></View></View>
            <Text accessibilityRole="header" style={[styles.heading,{textAlign:'center',color:colors.fg,fontSize:compact?32:39}]}>Take control of your money.</Text>
            <Text style={[styles.description,{textAlign:'center',color:colors.muted,marginBottom:compact?18:24}]}>Your spending, wallets and budgets. All in one place.</Text>
            {[[Wallet,'Track your daily spending','See where your cedis go.'],[MessageSquareText,'Smarter wallet logging','Review your MoMo transactions.'],[Headphones,'Your AI finance team','Chat or call when you need help.']].map(([Icon,title,detail])=>{const Glyph=Icon as typeof Wallet;return <View key={String(title)} style={{flexDirection:'row',alignItems:'center',marginBottom:13,gap:12}}><View style={{width:43,height:43,borderRadius:15,backgroundColor:colors.tint,alignItems:'center',justifyContent:'center'}}><Glyph size={21} color={colors.accent}/></View><View style={{flex:1}}><Text style={{fontSize:15,fontWeight:'700',color:colors.fg}}>{String(title)}</Text><Text style={{fontSize:13,lineHeight:19,color:colors.muted,marginTop:1}}>{String(detail)}</Text></View></View>;})}
          </>}
        </Animated.View>
        </ScrollView>
        {!isWelcome ? <View style={[styles.row,{minHeight:72,marginTop:4,paddingHorizontal:24}]}>
          <View accessibilityLabel={`Page ${page+1} of 3`} style={{flexDirection:'row',gap:8,alignItems:'center'}}>{slides.map((_,i)=>page===i ? <LinearGradient key={i} colors={theme==='dark'?['#3c875b','#9ce2ae']:['#c4e8cd','#146a3c']} start={{x:0,y:0}} end={{x:1,y:0}} style={{height:9,width:29,borderRadius:5}}/> : <View key={i} style={{height:9,width:9,borderRadius:5,backgroundColor:colors.muted,opacity:.55}}/>)}</View>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={page===2?'Go to Home':'Next introduction'} onPress={()=>go('next')} style={{minWidth:68,height:68,paddingHorizontal:page===2?25:0,gap:9,borderRadius:34,backgroundColor:colors.surface,borderColor:colors.edge,borderWidth:1,flexDirection:'row',alignItems:'center',justifyContent:'center',shadowColor:'#153424',shadowOpacity:.2,shadowRadius:13,shadowOffset:{width:0,height:6},elevation:6}}>
            {page===2&&<Text style={{color:colors.fg,fontSize:17,fontWeight:'800'}}>Go to Home</Text>}<ArrowRight size={page===2?22:29} color={colors.fg}/>
          </TouchableOpacity>
        </View> : <View style={{paddingHorizontal:24}}>
          <TouchableOpacity accessibilityRole="button" onPress={onRegister} style={styles.primary}><Text style={{color:'white',fontSize:16,fontWeight:'800',flex:1,textAlign:'center'}}>Get started</Text><ArrowRight size={22} color="white"/></TouchableOpacity>
          <Text style={{color:colors.muted,fontSize:12,textAlign:'center',marginTop:8}}>Create your account with your Ghana mobile number.</Text>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Sign in to an existing account" onPress={onLogin} style={{minHeight:48,justifyContent:'center',alignItems:'center',paddingVertical:8}}><Text style={{color:colors.muted,fontSize:14,textAlign:'center'}}>Already have an account? <Text style={{fontWeight:'800',color:colors.accent}}>Sign in</Text></Text></TouchableOpacity>
          {onClose && <Text style={{fontSize:11,color:colors.muted,textAlign:'center'}}>Preview only. Get started opens the tour; no account changes.</Text>}
        </View>}
    </View>
  </SafeAreaView>;
}
// Display only after successful signup. Completing/skipping always enters Home.
export function PostSignupWelcomeTour({ onComplete }: { onComplete: () => void }) {
  const [page,setPage]=useState(0);
  const onPage=(next:number)=>{ if (next===WELCOME_PAGE) onComplete(); else setPage(next); };
  return <WelcomeTour page={page} onPage={onPage} onRegister={onComplete} onLogin={onComplete}/>;
}
const styles=StyleSheet.create({row:{flexDirection:'row',alignItems:'center',justifyContent:'space-between'},art:{borderRadius:32,borderWidth:1,minHeight:273,overflow:'hidden'},demoLabel:{fontSize:10,fontWeight:'700',letterSpacing:1.2},eyebrow:{fontSize:11,fontWeight:'800',letterSpacing:1.8,marginBottom:8},heading:{fontWeight:'800',letterSpacing:-1.1,lineHeight:44},description:{fontSize:16,lineHeight:24,marginTop:12},iconButton:{width:46,height:46,borderRadius:23,borderWidth:1,alignItems:'center',justifyContent:'center'},primary:{minHeight:58,borderRadius:20,backgroundColor:'#116a3b',paddingHorizontal:18,paddingVertical:15,flexDirection:'row',alignItems:'center'}});
