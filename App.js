import 'react-native-gesture-handler';
import React, { useState, useEffect, useRef } from 'react';
import { StyleSheet, Text, View, TouchableOpacity, Dimensions, BackHandler, Image, Alert, ActivityIndicator } from 'react-native';
import { Audio } from 'expo-av';
import { Ionicons } from '@expo/vector-icons';
import Slider from '@react-native-community/slider';
import * as DocumentPicker from 'expo-document-picker';
import * as MediaLibrary from 'expo-media-library';
import * as mmb from 'music-metadata-browser';
import * as ImagePicker from 'expo-image-picker';
import { Buffer } from 'buffer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import DraggableFlatList, { ScaleDecorator } from 'react-native-draggable-flatlist';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import * as FileSystem from 'expo-file-system';

global.Buffer = Buffer;
const { width } = Dimensions.get('window');
const ASSET_IMAGES = { 'default': require('./assets/icon.png') };

export default function App() {
  const [currentView, setCurrentView] = useState('artists');
  const [selectedArtist, setSelectedArtist] = useState(null);
  const [selectedAlbum, setSelectedAlbum] = useState(null);
  const [sound, setSound] = useState(null);
  const [playingSong, setPlayingSong] = useState(null);
  const [isPaused, setIsPaused] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [status, setStatus] = useState({});
  const [library, setLibrary] = useState([]); 
  const [isSortMode, setIsSortMode] = useState(false);
  const [isDeleteMode, setIsDeleteMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  
  const flatListRef = useRef(null);

  // --- 画面遷移用（スクロールリセット付き） ---
  const navigateTo = (view, artist = null, album = null) => {
    // 遷移の瞬間に一番上へスクロールさせる
    flatListRef.current?.scrollToOffset({ offset: 0, animated: false });
    
    if (artist !== null) setSelectedArtist(artist);
    if (album !== null) setSelectedAlbum(album);
    setCurrentView(view);
    setIsMenuOpen(false); // 画面遷移時にメニューを閉じる
  };

  // --- データの読み込み ---
  useEffect(() => {
    const loadSavedData = async () => {
      try {
        const saved = await AsyncStorage.getItem('my_music_library');
        if (saved) {
          const parsed = JSON.parse(saved);
          const migrated = parsed.map(artist => ({
            ...artist,
            id: artist.id || `art-${Date.now()}-${Math.random()}`,
            albums: (artist.albums || []).map(album => ({
              ...album,
              id: album.id || `alb-${Date.now()}-${Math.random()}`,
              songs: (album.songs || []).map(song => ({
                ...song,
                id: song.id || `snd-${Date.now()}-${Math.random()}`
              }))
            }))
          }));
          setLibrary(migrated);
        }
      } catch (e) { console.error(e); }
    };
    loadSavedData();
  }, []);

  // --- データの保存 ---
  useEffect(() => {
    if (library.length > 0) {
      AsyncStorage.setItem('my_music_library', JSON.stringify(library));
    }
  }, [library]);

  // --- 初期設定と戻るボタン ---
  useEffect(() => {
    const setup = async () => {
      await Audio.setAudioModeAsync({
        staysActiveInBackground: true,
        shouldDuckAndroid: true,
        playThroughEarpieceAndroid: false,
      });
    };
    setup();

    const backAction = () => {
      if (isDeleteMode) { setIsDeleteMode(false); setSelectedIds([]); return true; }
      if (isSortMode) { setIsSortMode(false); return true; }
      if (currentView === 'player') { setCurrentView('songs'); return true; }
      if (currentView === 'songs') { setCurrentView('albums'); return true; }
      if (currentView === 'albums') { setCurrentView('artists'); return true; }
      return false;
    };
    const backHandler = BackHandler.addEventListener('hardwareBackPress', backAction);
    return () => backHandler.remove();
  }, [currentView, isDeleteMode, isSortMode]);

  // --- 削除ロジック ---
  const deleteSelectedItems = async () => {
    if (selectedIds.length === 0) { setIsDeleteMode(false); return; }
    Alert.alert("Delete Items", `Are you sure you want to delete ${selectedIds.length} items?`, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: async () => {
          setIsLoading(true);
          try {
            let tempLib = [...library];
            for (const id of selectedIds) {
              tempLib.forEach(art => {
                art.albums.forEach(alb => {
                  const song = alb.songs.find(s => s.id === id);
                  if (song && song.uri) {
                    FileSystem.deleteAsync(song.uri, { idempotent: true }).catch(e => console.log("File delete error", e));
                  }
                });
              });
              if (currentView === 'artists') tempLib = tempLib.filter(a => a.id !== id);
              else if (currentView === 'albums') tempLib = tempLib.map(a => ({ ...a, albums: a.albums.filter(alb => alb.id !== id) }));
              else if (currentView === 'songs') tempLib = tempLib.map(a => ({ ...a, albums: a.albums.map(alb => ({ ...alb, songs: alb.songs.filter(s => s.id !== id) })) }));
            }
            setLibrary(tempLib);
            if (currentView === 'albums') setSelectedArtist(prev => ({ ...prev, albums: prev.albums.filter(alb => !selectedIds.includes(alb.id)) }));
            if (currentView === 'songs') setSelectedAlbum(prev => ({ ...prev, songs: prev.songs.filter(s => !selectedIds.includes(s.id)) }));
            setSelectedIds([]);
            setIsDeleteMode(false);
          } finally { setIsLoading(false); }
        }
      }
    ]);
  };

  const toggleSelection = (id) => {
    setSelectedIds(prev => prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]);
  };

  // --- 再生ロジック ---
  async function loadAndPlay(songObj, album) {
    if (isLoading) return;
    try {
      setIsLoading(true);
      if (sound) await sound.unloadAsync();
      const { sound: newSound } = await Audio.Sound.createAsync(
        { uri: songObj.uri }, { shouldPlay: true }, 
        (st) => { setStatus(st); if (st.didJustFinish && !st.isLooping) playNextSong(); }
      );
      setSound(newSound);
      setPlayingSong(songObj.title);
      setSelectedAlbum(album);
      setIsPaused(false);
      setCurrentView('player');
    } catch (error) { Alert.alert("Error", "Playback failed"); } finally { setIsLoading(false); }
  }

  const playNextSong = () => {
    if (!selectedAlbum) return;
    const currentIndex = selectedAlbum.songs.findIndex(s => s.title === playingSong);
    if (currentIndex < selectedAlbum.songs.length - 1) loadAndPlay(selectedAlbum.songs[currentIndex + 1], selectedAlbum);
  };

  const playPreviousSong = () => {
    if (!selectedAlbum) return;
    const currentIndex = selectedAlbum.songs.findIndex(s => s.title === playingSong);
    if (currentIndex > 0) loadAndPlay(selectedAlbum.songs[currentIndex - 1], selectedAlbum);
    else sound?.setPositionAsync(0);
  };

  const formatTime = (millis) => {
    if (!millis) return "0:00";
    const sec = Math.floor(millis / 1000);
    return `${Math.floor(sec / 60)}:${(sec % 60).toString().padStart(2, '0')}`;
  };

  const pickAndScanSongs = async () => {
    try {
      const { status: libStatus } = await MediaLibrary.requestPermissionsAsync();
      if (libStatus !== 'granted') return Alert.alert("Error", "Permission required");
      const result = await DocumentPicker.getDocumentAsync({ type: 'audio/*', copyToCacheDirectory: true, multiple: true });
      if (result.canceled) return;
      setIsLoading(true);
      let tempLib = [...library];
      for (const file of result.assets) {
        try {
          const fileName = `${Date.now()}-${file.name}`;
          const permanentUri = FileSystem.documentDirectory + fileName;
          await FileSystem.copyAsync({ from: file.uri, to: permanentUri });
          const res = await fetch(permanentUri);
          const blob = await res.blob();
          const meta = await mmb.parseBlob(blob);
          const artistN = meta.common.artist || "Unknown Artist";
          const albumT = meta.common.album || "Unknown Album";
          const title = meta.common.title || file.name.replace(/\.[^/.]+$/, "");
          let art = tempLib.find(a => a.artist === artistN);
          if (!art) { art = { id: `art-${Date.now()}-${Math.random()}`, artist: artistN, albums: [] }; tempLib.push(art); }
          let alb = art.albums.find(al => al.title === albumT);
          if (!alb) { alb = { id: `alb-${Date.now()}-${Math.random()}`, title: albumT, songs: [] }; art.albums.push(alb); }
          alb.songs.push({ id: `snd-${Date.now()}-${Math.random()}`, title, uri: permanentUri });
        } catch (e) { console.log("Scan error", e); }
      }
      setLibrary(tempLib);
    } finally { setIsLoading(false); }
  };

  const changeCover = async (type, id) => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') return;
    let result = await ImagePicker.launchImageLibraryAsync({ allowsEditing: true, aspect: [1,1], quality: 0.5 });
    if (!result.canceled) {
      const uri = result.assets[0].uri;
      const updated = library.map(art => {
        if (type === 'artist' && art.id === id) { setSelectedArtist({...art, customArtistCover: uri}); return {...art, customArtistCover: uri}; }
        if (type === 'album') {
          return {...art, albums: art.albums.map(alb => {
            if (alb.id === id) { if(selectedAlbum?.id===id) setSelectedAlbum({...alb, customCover: uri}); return {...alb, customCover: uri}; }
            return alb;
          })};
        }
        return art;
      });
      setLibrary(updated);
    }
  };

  const handleDragEnd = (data) => {
    if (currentView === 'artists') setLibrary(data);
    else if (currentView === 'albums') {
      const updated = library.map(a => a.id === selectedArtist.id ? { ...a, albums: data } : a);
      setLibrary(updated);
      setSelectedArtist({ ...selectedArtist, albums: data });
    } else if (currentView === 'songs') {
      const updated = library.map(a => a.id === selectedArtist.id ? { ...a, albums: a.albums.map(al => al.id === selectedAlbum.id ? { ...al, songs: data } : al) } : a);
      setLibrary(updated);
      setSelectedAlbum({ ...selectedAlbum, songs: data });
    }
  };

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <View style={styles.container}>
        {isLoading && <ActivityIndicator size="large" color="#000" style={styles.loader} />}

        {currentView !== 'player' && (
          <DraggableFlatList
            ref={flatListRef}
            data={currentView === 'artists' ? library : currentView === 'albums' ? selectedArtist.albums : selectedAlbum?.songs || []}
            onDragEnd={({ data }) => handleDragEnd(data)}
            keyExtractor={(item) => item.id}
            renderItem={({ item, drag, isActive }) => (
              <ScaleDecorator>
                <TouchableOpacity
                  onLongPress={isSortMode ? drag : null}
                  disabled={isActive}
                  onPress={() => {
                    if (isDeleteMode) return toggleSelection(item.id);
                    if (isSortMode) return;
                    if (currentView === 'artists') navigateTo('albums', item);
                    else if (currentView === 'albums') navigateTo('songs', selectedArtist, item);
                    else loadAndPlay(item, selectedAlbum);
                  }}
                  style={[styles.itemRow, { backgroundColor: isActive ? '#f8f8f8' : (selectedIds.includes(item.id) ? '#ffe5e5' : '#fff') }]}
                >
                  <View style={styles.itemMain}><Text style={styles.itemText}>{item.artist || item.title}</Text></View>
                  {(isDeleteMode || isSortMode) && (
                    <View style={styles.dragHandle}>
                      <Ionicons name={isDeleteMode ? (selectedIds.includes(item.id) ? "checkbox" : "square-outline") : "reorder-three"} size={24} color="#007AFF" />
                    </View>
                  )}
                </TouchableOpacity>
              </ScaleDecorator>
            )}
            ListHeaderComponent={() => (
              currentView !== 'artists' ? (
                <View>
                  <View style={styles.topImageWrapper}>
                    <Image source={currentView === 'albums' 
                      ? (selectedArtist.customArtistCover ? { uri: selectedArtist.customArtistCover } : ASSET_IMAGES['default'])
                      : (selectedAlbum?.customCover ? { uri: selectedAlbum.customCover } : ASSET_IMAGES['default'])} style={styles.topImage} />
                    {!isSortMode && !isDeleteMode && <TouchableOpacity style={styles.iconOnlyButton} onPress={() => currentView === 'albums' ? changeCover('artist', selectedArtist.id) : changeCover('album', selectedAlbum.id)}>
                      <Ionicons name="camera" size={22} color="#fff" /></TouchableOpacity>}
                  </View>
                  <Text style={styles.headerTitle}>{currentView === 'albums' ? selectedArtist.artist : selectedAlbum?.title}</Text>
                </View>
              ) : <Text style={[styles.header, {paddingHorizontal: 30}]}>Artists</Text>
            )}
            ListFooterComponent={() => (
              <View style={styles.footerContainer}>
                {isMenuOpen && !isDeleteMode && !isSortMode && (
                  <View style={styles.expandedMenu}>
                    {currentView === 'artists' && (
                      <TouchableOpacity onPress={() => { pickAndScanSongs(); setIsMenuOpen(false); }} style={styles.menuItem}>
                        <Ionicons name="add-circle-outline" size={22} color="#007AFF" />
                        <Text style={styles.menuItemText}>Add Music</Text>
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity style={styles.menuItem} onPress={() => { setIsDeleteMode(true); setIsMenuOpen(false); }}>
                      <Ionicons name="trash-outline" size={20} color="#007AFF" />
                      <Text style={styles.menuItemText}>Delete Mode</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[styles.menuItem, { borderBottomWidth: 0 }]} onPress={() => { setIsSortMode(true); setIsMenuOpen(false); }}>
                      <Ionicons name="swap-vertical" size={20} color="#007AFF" />
                      <Text style={styles.menuItemText}>Sort Mode</Text>
                    </TouchableOpacity>
                  </View>
                )}

                <View style={{ flexDirection: 'row', gap: 20 }}>
                  {isDeleteMode ? (
                    <>
                      <TouchableOpacity style={styles.sortToggleBtn} onPress={deleteSelectedItems}>
                        <Text style={styles.sortToggleText}>{`Delete (${selectedIds.length})`}</Text>
                      </TouchableOpacity>
                      <TouchableOpacity style={styles.sortToggleBtn} onPress={() => { setIsDeleteMode(false); setSelectedIds([]); }}>
                        <Text style={styles.sortToggleText}>Cancel</Text>
                      </TouchableOpacity>
                    </>
                  ) : isSortMode ? (
                    <TouchableOpacity style={styles.sortToggleBtn} onPress={() => setIsSortMode(false)}>
                      <Text style={styles.sortToggleText}>Done</Text>
                    </TouchableOpacity>
                  ) : (
                    <TouchableOpacity style={styles.editSimpleBtn} onPress={() => setIsMenuOpen(!isMenuOpen)}>
                      <Ionicons name={isMenuOpen ? "close" : "ellipsis-horizontal"} size={24} color="#007AFF" />
                      <Text style={styles.editSimpleBtnText}>{isMenuOpen ? "Close" : "Edit"}</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            )}
            contentContainerStyle={{ paddingBottom: 250 }}
          />
        )}

        {currentView === 'player' && (
          <View style={styles.playerView}>
            <Image source={selectedAlbum?.customCover ? { uri: selectedAlbum.customCover } : ASSET_IMAGES['default']} style={styles.playerAlbumArt} />
            <Text style={styles.playerSongTitle} numberOfLines={1}>{playingSong}</Text>
            <Text style={styles.playerAlbumName} numberOfLines={1}>{selectedAlbum?.title}</Text>
            <Text style={styles.playerArtistName}>{selectedArtist?.artist}</Text>
            <View style={styles.sliderContainer}>
              <Slider
                style={styles.slider}
                minimumValue={0}
                maximumValue={status.durationMillis || 1}
                value={status.positionMillis || 0}
                onSlidingComplete={v => sound?.setPositionAsync(v)}
                minimumTrackTintColor="#000" thumbTintColor="#000"
              />
              <View style={styles.timeInfo}>
                <Text style={styles.timeText}>{formatTime(status.positionMillis)}</Text>
                <Text style={styles.timeText}>{formatTime(status.durationMillis)}</Text>
              </View>
            </View>
            <View style={styles.controls}>
              <TouchableOpacity onPress={playPreviousSong}><Ionicons name="play-back" size={40} color="#000" /></TouchableOpacity>
              <TouchableOpacity style={styles.playBtnCircle} onPress={() => { if (isPaused) { sound.playAsync(); setIsPaused(false); } else { sound.pauseAsync(); setIsPaused(true); } }}>
                <Ionicons name={isPaused ? "play" : "pause"} size={50} color="#000" />
              </TouchableOpacity>
              <TouchableOpacity onPress={playNextSong}><Ionicons name="play-forward" size={40} color="#000" /></TouchableOpacity>
            </View>
            <TouchableOpacity style={styles.closePlayerBtn} onPress={() => setCurrentView('songs')}>
              <Ionicons name="chevron-down" size={30} color="#ccc" />
            </TouchableOpacity>
          </View>
        )}

        {playingSong && currentView !== 'player' && (
          <TouchableOpacity style={styles.miniPlayer} onPress={() => setCurrentView('player')}>
            <View style={styles.miniTextContainer}>
              <Text style={styles.miniSongTitle} numberOfLines={1}>{playingSong}</Text>
              <Text style={styles.miniArtistName} numberOfLines={1}>{selectedArtist?.artist}</Text>
            </View>
            <TouchableOpacity onPress={() => { if (isPaused) { sound.playAsync(); setIsPaused(false); } else { sound.pauseAsync(); setIsPaused(true); } }}>
              <Ionicons name={isPaused ? "play" : "pause"} size={30} color="#000" />
            </TouchableOpacity>
          </TouchableOpacity>
        )}
      </View>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff', paddingTop: 50 },
  loader: { position: 'absolute', top: '50%', left: '50%', zIndex: 99, transform: [{translateX: -25}, {translateY: -25}] },
  header: { fontSize: 28, fontWeight: '800', marginVertical: 25, color: '#000' },
  headerTitle: { fontSize: 28, fontWeight: '800', marginVertical: 25, color: '#000', paddingHorizontal: 30 },
  itemRow: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 0.5, borderBottomColor: '#f0f0f0', height: 75 },
  itemMain: { flex: 1, paddingHorizontal: 30, justifyContent: 'center' },
  itemText: { fontSize: 17, color: '#333' },
  dragHandle: { paddingHorizontal: 20 },
  footerContainer: { paddingVertical: 40, alignItems: 'center' },
  sortToggleBtn: { padding: 15 },
  sortToggleText: { color: '#007AFF', fontSize: 16, fontWeight: '600' },
  topImageWrapper: { width: width, height: width * 0.85, position: 'relative' },
  topImage: { width: '100%', height: '100%', resizeMode: 'cover' },
  iconOnlyButton: { position: 'absolute', bottom: 20, right: 20, backgroundColor: 'rgba(0,0,0,0.4)', width: 48, height: 48, borderRadius: 24, justifyContent: 'center', alignItems: 'center' },
  playerView: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 40 },
  playerAlbumArt: { width: width * 0.8, height: width * 0.8, borderRadius: 20, marginBottom: 30 },
  playerSongTitle: { fontSize: 24, fontWeight: 'bold', marginBottom: 2, textAlign: 'center' },
  playerAlbumName: { fontSize: 16, color: '#888', marginBottom: 2, textAlign: 'center' },
  playerArtistName: { fontSize: 18, color: '#666', marginBottom: 30, textAlign: 'center' },
  sliderContainer: { width: '100%', marginBottom: 30 },
  slider: { width: '100%', height: 40 },
  timeInfo: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 5 },
  timeText: { fontSize: 12, color: '#999' },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', width: '100%' },
  playBtnCircle: { width: 80, height: 80, backgroundColor: '#f0f0f0', borderRadius: 40, justifyContent: 'center', alignItems: 'center' },
  closePlayerBtn: { position: 'absolute', top: 20 },
  miniPlayer: { position: 'absolute', bottom: 100, left: 15, right: 15, height: 65, backgroundColor: '#fff', borderRadius: 15, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, elevation: 10, shadowColor: '#000', shadowOpacity: 0.1, shadowRadius: 10, borderWidth: 1, borderColor: '#eee' },
  miniTextContainer: { flex: 1 },
  miniSongTitle: { fontSize: 15, fontWeight: 'bold' },
  miniArtistName: { fontSize: 13, color: '#888' },
  
  // Editボタン・メニュー用スタイル
  editSimpleBtn: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 15 },
  editSimpleBtnText: { fontSize: 16, fontWeight: '600', color: '#007AFF', marginLeft: 6 },
  expandedMenu: { 
    backgroundColor: '#fff', 
    borderRadius: 15, 
    width: width * 0.5, 
    marginBottom: 10, 
    elevation: 5, 
    shadowColor: '#000', 
    shadowOpacity: 0.1, 
    shadowRadius: 10, 
    borderWidth: 1, 
    borderColor: '#eee', 
    overflow: 'hidden' 
  },
  menuItem: { flexDirection: 'row', alignItems: 'center', paddingVertical: 15, paddingHorizontal: 20, borderBottomWidth: 1, borderBottomColor: '#f0f0f0' },
  menuItemText: { color: '#007AFF', fontSize: 16, fontWeight: '600', marginLeft: 10 },
});