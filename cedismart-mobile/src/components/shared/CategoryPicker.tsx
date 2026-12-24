import React, { useMemo, useCallback, useState, useEffect } from 'react';
import { GlassSheetBackground } from '../glass/GlassSheetBackground';
import { View, Text, TouchableOpacity, ActivityIndicator, ScrollView, useWindowDimensions } from 'react-native';
import { BottomSheetBackdrop, BottomSheetFlatList } from '@gorhom/bottom-sheet';
import BottomSheet from './AppBottomSheet';
import { useQuery } from '@tanstack/react-query';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useThemeStore } from '../../stores/themeStore';
import { profileGet } from '../../api/client';
import { Clock } from 'lucide-react-native';
import { CategoryIcon } from './CategoryIcon';
import { categoryGridColumns, categoryTint } from '../../utils/categoryPresentation';
import { useAuthStore } from '../../stores/authStore';
import { useGlassTabBarMetrics } from '../glass/useGlassTabBarMetrics';

interface Category {
  id: string;
  name: string;
  color: string | null;
  icon: string | null;
}

interface CategoryPickerProps {
  bottomSheetRef: React.RefObject<BottomSheet | null>;
  type: 'income' | 'expense';
  onSelect: (categoryId: string, categoryName: string) => void;
}

const CategoryPicker: React.FC<CategoryPickerProps> = ({ bottomSheetRef, type, onSelect }) => {
  const { width, fontScale } = useWindowDimensions();
  const columns = categoryGridColumns(width, fontScale);
  const { clearance: tabBarClearance } = useGlassTabBarMetrics();
  const theme = useThemeStore((state) => state.theme);
  const isDark = theme === 'dark';
  const snapPoints = useMemo(() => fontScale >= 1.3 ? ['90%', '100%'] : ['68%', '100%'], [fontScale]);
  const user = useAuthStore((state) => state.user);
  const [recentIds, setRecentIds] = useState<string[]>([]);

  const storageKey = `recent_categories_${user?.id}_${type}`;

  useEffect(() => {
    let current = true;
    setRecentIds([]);
    if (!user?.id) return;
    AsyncStorage.getItem(storageKey)
      .then((raw) => {
        if (!current) return;
        if (raw) {
          const saved = JSON.parse(raw);
          setRecentIds(Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string').slice(0, 4) : []);
        } else {
          setRecentIds([]);
        }
      })
      .catch(() => { if (current) setRecentIds([]); });
    return () => { current = false; };
  }, [storageKey, user?.id]);

  const { data: categories, isLoading, isError, refetch } = useQuery<Category[]>({
    queryKey: ['categories', type, user?.id],
    queryFn: async () => {
      const response = await profileGet(user?.id, `/categories/?type=${type}`);
      return response.data;
    },
    enabled: !!user?.id
  });

  const recentCategories = useMemo(() => {
    if (!categories || recentIds.length === 0) return [];
    return recentIds
      .map((id) => categories.find((c) => c.id === id))
      .filter((c): c is Category => !!c)
      .slice(0, 4);
  }, [categories, recentIds]);

  const renderBackdrop = useCallback(
    (props: any) => (
      <BottomSheetBackdrop {...props} disappearsOnIndex={-1} appearsOnIndex={0} opacity={0.5} />
    ),
    []
  );

  const handleSelect = (id: string, name: string) => {
    const updated = [id, ...recentIds.filter((r) => r !== id)].slice(0, 4);
    setRecentIds(updated);
    AsyncStorage.setItem(storageKey, JSON.stringify(updated)).catch(() => {});
    onSelect(id, name);
    bottomSheetRef.current?.close();
  };

  return (
    <BottomSheet
      ref={bottomSheetRef}
      index={-1}
      snapPoints={snapPoints}
      backdropComponent={renderBackdrop}
      enablePanDownToClose
      backgroundComponent={GlassSheetBackground}
      handleIndicatorStyle={{ backgroundColor: theme === 'dark' ? '#374151' : '#D1D5DB', width: 40 }}
    >
      <View className="px-6 pb-4 flex-1">
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <Text style={{ flex: 1, flexShrink: 1, marginRight: 12 }} className={`text-xl font-bold ${isDark ? 'text-dark-charcoal' : 'text-charcoal'}`}>
            Select {type === 'income' ? 'Income' : 'Expense'} Category
          </Text>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close category picker" onPress={() => bottomSheetRef.current?.close()} style={{ flexShrink: 0, minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center' }}>
            <Text className={`${isDark ? 'text-[#4ade80]' : 'text-primary'} font-bold`}>Close</Text>
          </TouchableOpacity>
        </View>

        {recentCategories.length > 0 && (
          <View className="mb-4">
            <View className="flex-row items-center mb-2">
              <Clock size={12} color={isDark ? '#9ca3af' : '#6b7280'} />
              <Text className={`ml-1.5 text-xs font-bold ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
                Recently Used
              </Text>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              {recentCategories.map((cat) => {
                return (
                  <TouchableOpacity
                    key={`recent-${cat.id}`}
                    accessibilityRole="button" accessibilityLabel={`Recently used: ${cat.name}`}
                    style={{minHeight:44,maxWidth:Math.min(230, width - 58)}}
                    onPress={() => handleSelect(cat.id, cat.name)}
                    className={`mr-2.5 px-3.5 py-2 rounded-2xl border flex-row items-center ${
                      isDark ? 'bg-white/10 border-white/15' : 'bg-black/5 border-black/10'
                    }`}
                  >
                    <CategoryIcon name={cat.name} icon={cat.icon} dark={isDark} size={18} />
                    <Text className={`ml-2 text-sm font-bold flex-shrink ${isDark ? 'text-white' : 'text-charcoal'}`}>
                      {cat.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        )}
        
        {isLoading ? (
          <ActivityIndicator size="large" color={isDark ? '#4ade80' : '#0A6E4A'} className="mt-8" />
        ) : isError && !categories ? (
          <TouchableOpacity onPress={() => void refetch()} className="py-6"><Text accessibilityRole="alert" className="text-error text-center">Could not load categories. Tap to retry.</Text></TouchableOpacity>
        ) : (
          <BottomSheetFlatList
            data={categories}
            keyExtractor={(item) => item.id}
            key={`category-grid-${columns}`}
            numColumns={columns}
            columnWrapperStyle={{ gap: 10, marginBottom: 16 }}
            renderItem={({ item }) => {
              return (
                <TouchableOpacity
                  onPress={() => handleSelect(item.id, item.name)}
                  accessibilityRole="button" accessibilityLabel={item.name}
                  style={{alignItems:'center', width: Math.floor((width - 48 - (columns - 1) * 10) / columns), minHeight: 82, paddingVertical: 5}}
                >
                  <View
                    style={{
                      width: 56,
                      height: 56,
                      borderRadius: 20,
                      alignItems: 'center',
                      justifyContent: 'center',
                      marginBottom: 8,
                      backgroundColor: categoryTint(item.color, isDark),
                      borderWidth: 1,
                      borderColor: isDark ? '#496456' : '#d1e4d8',
                    }}
                  >
                    <CategoryIcon name={item.name} icon={item.icon} dark={isDark} size={24} />
                  </View>
                  <Text 
                    className={`text-sm font-medium ${isDark ? 'text-dark-charcoal' : 'text-charcoal'} text-center`}
                  >
                    {item.name}
                  </Text>
                </TouchableOpacity>
              );
            }}
            contentContainerStyle={{ paddingBottom: tabBarClearance + 40 }}
            ListEmptyComponent={
              <Text className={`text-center ${isDark ? 'text-gray-400' : 'text-gray-500'} mt-8`}>No categories found.</Text>
            }
          />
        )}
      </View>
    </BottomSheet>
  );
};

export default CategoryPicker;
