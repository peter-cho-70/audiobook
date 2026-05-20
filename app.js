/**
 * AudioBox - App Logic (Local Storage Persistence)
 */



const API_BASE = "http://" + window.location.hostname + ":8000/api";

let MOCK_DATA = [];

function saveData() {
    try {
        localStorage.setItem('audiobox_data', JSON.stringify(MOCK_DATA));
        if (window.audioPlayer) {
            localStorage.setItem('favoriteChannels', JSON.stringify(window.audioPlayer.favoriteChannels));
            fetch(API_BASE + "/data", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    audiobox_data: MOCK_DATA,
                    favorite_channels: window.audioPlayer.favoriteChannels
                })
            }).catch(e => console.error("Server save error", e));
        }
    } catch (e) {
        console.error("Failed to save data", e);
    }
}

class AudioPlayer {
    constructor() {
        this.synth = window.speechSynthesis;
        this.voices = [];
        this.isPlaying = false;
        this.currentArticle = null;
        this.speed = 1.0;
        this.targetVoice = null;
        
        // Routing State
        this.currentChannel = 'news';
        this.currentCategory = '전체';
        
        this.chunks = [];
        this.currentChunkIndex = 0;
        this.chunkStartPos = 0;
        this.progressTimer = null;
        this.exactPos = -1;
        this.pauseTime = 0;
        this.chunkStartTime = 0;
        this.elapsedBeforePause = 0;
        
        // DOM Elements
        this.playPauseBtn = document.getElementById('play-pause-btn');
        this.skipBackBtn = document.getElementById('skip-back-btn');
        this.skipForwardBtn = document.getElementById('skip-forward-btn');
        
        this.fullPlayPause = document.getElementById('full-play-pause');
        this.fullSkipBack = document.getElementById('full-skip-back');
        this.fullSkipForward = document.getElementById('full-skip-forward');
        
        this.progressFill = document.getElementById('progress-fill');
        this.currentTitle = document.getElementById('current-title');
        this.currentMeta = document.getElementById('current-meta');
        this.speedBtn = document.getElementById('speed-btn');
        this.articlesContainer = document.getElementById('articles-container');
        
        this.fullPlayer = document.getElementById('full-player');
        this.highlightContainer = document.getElementById('highlight-container');
        this.fullTitle = document.getElementById('full-title');
        this.fullSourceLink = document.getElementById('full-source-link');
        this.fullCategory = document.getElementById('full-category');
        this.fullProgressFill = document.getElementById('full-progress-fill');
        
        let savedFavs = JSON.parse(localStorage.getItem('favoriteChannels'));
        if (!savedFavs || Array.isArray(savedFavs)) {
            this.favoriteChannels = { stocks: [], knowledge: [], youtube: [] };
        } else {
            this.favoriteChannels = savedFavs;
        }

        let savedProfile = JSON.parse(localStorage.getItem('userProfile'));
        this.userProfile = savedProfile || {
            name: '사용자',
            newsInterests: ['정치', '경제', '사회', 'IT/과학', '세계'],
            stockInterests: ['삼성전자'],
            bibleMode: 'sequential'
        };
        
        this.init();
    }

    init() {
        this.loadVoices();
        this.renderArticles();
        this.setupEventListeners();
        this.unlockAudio();
        this.renderFavoriteChannels();
        this.updateChannelUI();
    }

    updateChannelUI() {
        const tabsSection = document.getElementById('category-tabs');
        const channelTitle = document.getElementById('channel-title');
        
        if (this.currentChannel === 'news') {
            if (tabsSection) tabsSection.style.display = 'block';
            if (channelTitle) channelTitle.textContent = '최신 뉴스 브리핑';
        } else {
            if (tabsSection) tabsSection.style.display = 'none';
            const names = { stocks: '증권 리포트', knowledge: '지식 창고', youtube: '유튜브 요약', saved: '보관함', bible: '성경 말씀', routine: '🌅 모닝 루틴' };
            if (channelTitle) channelTitle.textContent = names[this.currentChannel] || '';
        }
        
        const fetchBtn = document.getElementById('fetch-news-btn');
        if (fetchBtn) {
            fetchBtn.style.display = (this.currentChannel === 'news') ? 'block' : 'none';
        }
        
        const aiBox = document.getElementById('quick-ai-box');
        if (aiBox) {
            aiBox.style.display = ['stocks', 'knowledge', 'youtube'].includes(this.currentChannel) ? 'block' : 'none';
        }

        const bibleSelector = document.getElementById('bible-selector');
        if (bibleSelector) {
            bibleSelector.style.display = (this.currentChannel === 'bible') ? 'block' : 'none';
        }
            
        const channelSearchGroup = document.getElementById('channel-search-group');
        const favGroup = document.getElementById('favorite-channels-group');
        const input = document.getElementById('header-channel-input');
        if (channelSearchGroup) {
            const show = ['news', 'stocks', 'knowledge', 'youtube'].includes(this.currentChannel);
            channelSearchGroup.style.display = show ? 'flex' : 'none';
            
            if (this.currentChannel === 'news') {
                if (input) input.placeholder = "네이버 뉴스 키워드 검색";
                if (favGroup) favGroup.style.display = 'none';
            } else {
                if (input) input.placeholder = "유튜브 채널(예:@3protv)";
                if (favGroup) favGroup.style.display = show ? 'flex' : 'none';
            }
            
            const listWrapper = document.getElementById('header-videos-list');
            const listContainer = document.getElementById('videos-list-container');
            if (listWrapper) listWrapper.style.display = 'none';
            if (listContainer) listContainer.innerHTML = '';
        }
        
        this.renderFavoriteChannels();
        this.renderBibleSelector();
    }

    renderBibleSelector() {
        if (this.currentChannel !== 'bible') return;
        
        const bookSelect = document.getElementById('bible-book-select');
        const chapterSelect = document.getElementById('bible-chapter-select');
        const verseSelect = document.getElementById('bible-verse-select');
        
        if (!bookSelect || !BIBLE_META || !BIBLE_VERSES) return;
        
        // Populate Books - Only those with available content
        if (bookSelect.options.length === 0) {
            const availableBookIds = new Set(Object.keys(BIBLE_VERSES).map(key => parseInt(key.split('-')[0])));
            
            BIBLE_META.forEach(book => {
                if (availableBookIds.has(book.id)) {
                    const opt = document.createElement('option');
                    opt.value = book.id;
                    opt.textContent = book.name;
                    bookSelect.appendChild(opt);
                }
            });
            
            bookSelect.onchange = () => this.populateChapters();
            chapterSelect.onchange = () => this.populateVerses();
            
            document.getElementById('bible-view-btn').onclick = () => this.loadBibleContent();
            
            this.populateChapters();
        }
    }

    populateChapters() {
        const bookId = parseInt(document.getElementById('bible-book-select').value);
        const chapterSelect = document.getElementById('bible-chapter-select');
        const book = BIBLE_META.find(b => b.id === bookId);
        
        chapterSelect.innerHTML = '';
        
        // Only show chapters that have content in BIBLE_VERSES
        const availableChapters = Object.keys(BIBLE_VERSES)
            .filter(key => key.startsWith(`${bookId}-`))
            .map(key => parseInt(key.split('-')[1]))
            .sort((a, b) => a - b);

        availableChapters.forEach(i => {
            const opt = document.createElement('option');
            opt.value = i;
            opt.textContent = `${i}장`;
            chapterSelect.appendChild(opt);
        });
        this.populateVerses();
    }

    populateVerses() {
        const bookId = parseInt(document.getElementById('bible-book-select').value);
        const chapter = parseInt(document.getElementById('bible-chapter-select').value);
        const verseSelect = document.getElementById('bible-verse-select');
        
        verseSelect.innerHTML = '<option value="all">장 전체</option>';
        
        // Get available verses for this chapter from data
        const verses = getChapter(bookId, chapter);
        if (verses) {
            verses.forEach((v, idx) => {
                const opt = document.createElement('option');
                opt.value = idx + 1;
                opt.textContent = `${idx + 1}절`;
                verseSelect.appendChild(opt);
            });
        } else {
            // If data doesn't exist for this chapter, just show dummy verses based on meta if needed, 
            // but our bible_data.js only has a few chapters.
            // Let's just show what's in BIBLE_VERSES.
        }
    }

    loadBibleContent() {
        const bookId = parseInt(document.getElementById('bible-book-select').value);
        const chapter = parseInt(document.getElementById('bible-chapter-select').value);
        const verseVal = document.getElementById('bible-verse-select').value;
        const book = BIBLE_META.find(b => b.id === bookId);
        
        let title = `${book.name} ${chapter}장`;
        let content = "";
        
        if (verseVal === 'all') {
            const verses = getChapter(bookId, chapter);
            if (verses) {
                content = verses.map((v, i) => `[${i+1}] ${v}`).join('\n');
            } else {
                content = "해당 장의 데이터가 수록되지 않았습니다. (샘플 데이터 확인 필요)";
            }
        } else {
            const vIdx = parseInt(verseVal);
            const vText = getVerse(bookId, chapter, vIdx);
            title += ` ${vIdx}절`;
            content = vText || "해당 절의 데이터가 없습니다.";
        }
        
        const bibleArticle = {
            id: Date.now(),
            channel: 'bible',
            category: '성경',
            title: title,
            content: content,
            meta: `${book.testament === 'OT' ? '구약' : '신약'} • 개역한글`,
            icon: 'fa-bible',
            read: false,
            saved: false
        };
        
        // For bible, we don't necessarily want to save it to MOCK_DATA permanently, 
        // but to use the player, we should probably add it to a temporary list or MOCK_DATA.
        // Let's add it to MOCK_DATA so it shows up in the list.
        MOCK_DATA = MOCK_DATA.filter(a => a.channel !== 'bible'); // Clear previous bible selections from list to keep it clean
        MOCK_DATA.unshift(bibleArticle);
        this.renderArticles();
        this.selectArticle(bibleArticle);
    }

    renderFavoriteChannels() {
        const group = document.getElementById('favorite-channels-group');
        if (!group) return;
        group.innerHTML = '';
        
        if (!['stocks', 'knowledge', 'youtube'].includes(this.currentChannel)) return;
        
        const currentCategoryFavs = this.favoriteChannels[this.currentChannel] || [];
        
        currentCategoryFavs.forEach((ch, idx) => {
            const btn = document.createElement('div');
            btn.style.cssText = 'display: flex; align-items: center; background: rgba(124,77,255,0.2); border: 1px solid var(--accent-color); border-radius: 8px; padding: 6px 12px; cursor: pointer; font-size: 0.85rem; color: white;';
            
            const textSpan = document.createElement('span');
            textSpan.innerText = ch;
            textSpan.onclick = () => {
                document.getElementById('header-channel-input').value = ch;
                document.getElementById('header-lookup-btn').click();
            };

            const delSpan = document.createElement('span');
            delSpan.innerHTML = '<i class="fas fa-times"></i>';
            delSpan.style.cssText = 'margin-left: 8px; color: rgba(255,255,255,0.5); cursor: pointer; transition: 0.2s;';
            delSpan.onmouseover = () => delSpan.style.color = '#ff4757';
            delSpan.onmouseout = () => delSpan.style.color = 'rgba(255,255,255,0.5)';
            delSpan.onclick = (e) => {
                e.stopPropagation();
                this.favoriteChannels[this.currentChannel].splice(idx, 1);
                saveData();
                this.renderFavoriteChannels();
            };

            btn.appendChild(textSpan);
            btn.appendChild(delSpan);
            group.appendChild(btn);
        });
        
        const currentInput = document.getElementById('header-channel-input')?.value.trim() || '';
        const starIcon = document.getElementById('save-channel-icon');
        if (starIcon) {
            starIcon.className = (currentCategoryFavs.includes(currentInput) && currentInput !== '') ? 'fas fa-star' : 'far fa-star';
        }
    }

    unlockAudio() {
        const unlock = () => {
            if (this.unlocked) return;
            const u = new SpeechSynthesisUtterance('');
            u.lang = 'ko-KR';
            u.volume = 0;
            this.synth.resume();
            this.synth.speak(u);
            this.unlocked = true;
            document.body.removeEventListener('touchstart', unlock);
            document.body.removeEventListener('click', unlock);
        };
        document.body.addEventListener('touchstart', unlock);
        document.body.addEventListener('click', unlock);
    }

    loadVoices() {
        const fetch = () => {
            this.voices = this.synth.getVoices();
            this.targetVoice = this.voices.find(v => (v.name.includes('Google') || v.name.includes('Neural') || v.name.includes('Yuna') || v.name.includes('Siri')) && v.lang.startsWith('ko')) 
                             || this.voices.find(v => v.lang.startsWith('ko'))
                             || this.voices[0];
        };
        if (this.synth.onvoiceschanged !== undefined) this.synth.onvoiceschanged = fetch;
        fetch();
    }

    getFilteredData() {
        let filtered = [];
        if (this.currentChannel === 'saved') {
            filtered = MOCK_DATA.filter(a => a.saved);
        } else {
            filtered = MOCK_DATA.filter(a => {
                if (a.channel !== this.currentChannel) return false;
                if (this.currentChannel === 'news' && this.currentCategory !== '전체' && a.category !== this.currentCategory) return false;
                return true;
            });
        }
        // 항상 최신순(ID가 큰 순서)으로 정렬하여 반환
        return filtered.sort((a, b) => b.id - a.id);
    }

    renderArticles() {
        this.articlesContainer.innerHTML = '';
        const filteredData = this.getFilteredData();
        
        if (filteredData.length === 0) {
            this.articlesContainer.innerHTML = `
                <div style="text-align: center; padding: 40px; color: var(--text-secondary);">
                    <i class="fas fa-folder-open" style="font-size: 3rem; margin-bottom: 15px; opacity: 0.5;"></i>
                    <p>현재 항목에 콘텐츠가 없습니다.<br>항목 추가 버튼을 눌러 추가해보세요.</p>
                </div>
            `;
            return;
        }

        filteredData.forEach((article, index) => {
            const card = document.createElement('div');
            card.className = 'article-card';
            if (article.read) card.classList.add('read');
            card.dataset.id = article.id;
            card.innerHTML = `
                <div class="article-main">
                    <div class="article-number" style="font-size: 1.2rem; font-weight: 700; color: var(--text-secondary); min-width: 25px; text-align: center; opacity: 0.6;">${index + 1}</div>
                    <div class="article-icon"><i class="fas ${article.icon}"></i></div>
                    <div class="article-info">
                        <span class="article-category">${article.category}</span>
                        <h4 class="article-title">${article.title}</h4>
                        <p class="article-meta">${article.meta}</p>
                    </div>
                    <div class="article-actions">
                        ${article.source_url ? `<a href="${article.source_url}" target="_blank" class="source-btn" title="원본 기사 보기" onclick="event.stopPropagation();"><i class="fas fa-external-link-alt"></i></a>` : ''}
                        <div class="save-btn ${article.saved ? 'active' : ''}" title="보관"><i class="${article.saved ? 'fas' : 'far'} fa-bookmark"></i></div>
                        <div class="delete-btn" title="삭제"><i class="fas fa-trash-alt"></i></div>
                        <div class="play-indicator"><i class="fas fa-play"></i></div>
                    </div>
                </div>
                <div class="article-body ${article.channel === 'routine' ? 'expanded' : ''}" id="body-${article.id}" style="${article.channel === 'routine' ? 'max-height: none; opacity: 1; padding-top: 16px;' : ''}">${article.content}</div>
            `;
            
            card.querySelector('.article-info').onclick = (e) => { e.stopPropagation(); this.toggleExpand(card); };
            card.querySelector('.save-btn').onclick = (e) => { e.stopPropagation(); this.toggleSaveArticle(article.id); };
            card.querySelector('.delete-btn').onclick = (e) => { e.stopPropagation(); this.deleteArticle(article.id); };
            card.onclick = () => this.selectArticle(article);
            
            this.articlesContainer.appendChild(card);
        });
        
        if (this.currentArticle) this.updateCardUI(this.currentArticle.id);
    }

    async fetchRealNews(silent = false) {
        const btn = document.getElementById('fetch-news-btn');
        if (btn && !silent) {
            btn.disabled = true;
            btn.innerHTML = '<i class="fas fa-spinner fa-spin" style="margin-right: 5px;"></i> 소식 수집 중...';
            btn.style.opacity = '0.7';
            btn.style.cursor = 'not-allowed';
        }

        const rssFeeds = [
            { category: '정치', url: "https://www.yonhapnewstv.co.kr/category/news/politics/feed/" },
            { category: '경제', url: "https://www.yonhapnewstv.co.kr/category/news/economy/feed/" },
            { category: '사회', url: "https://www.yonhapnewstv.co.kr/category/news/society/feed/" },
            { category: '세계', url: "https://www.yonhapnewstv.co.kr/category/news/international/feed/" },
            { category: 'IT/과학', url: "https://www.yonhapnewstv.co.kr/category/news/culture/feed/" } // IT/과학은 문화/생활 피드로 대체
        ];

        let totalCount = 0;
        const newArticles = [];

        try {
            for (const feed of rssFeeds) {
                if (btn) btn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> [${feed.category}] 수집 중...`;
                
                try {
                    const proxyUrl = `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(feed.url)}`;
                    const response = await fetch(proxyUrl);
                    const data = await response.json();
                    
                    if (data.status !== 'ok') continue;

                    // 각 카테고리별로 상위 3개씩만 가져오기
                    const itemsToFetch = data.items.slice(0, 3);
                    
                    for (let i = 0; i < itemsToFetch.length; i++) {
                        const item = itemsToFetch[i];
                        const title = (item.title || "").replace(/\[.*?\]/g, '').trim();
                        
                        // 중복 확인
                        if (MOCK_DATA.some(a => a.title === title) || newArticles.some(a => a.title === title)) continue;

                        const contentRaw = item.content || item.description || "";
                        const tempDiv = document.createElement("div");
                        tempDiv.innerHTML = contentRaw;
                        let textContent = (tempDiv.textContent || tempDiv.innerText || "").trim();
                        textContent = textContent.replace(/\s+/g, ' ');

                        newArticles.push({
                            id: Date.now() + Math.floor(Math.random() * 1000),
                            channel: 'news',
                            category: feed.category,
                            title: title,
                            content: textContent,
                            meta: `연합뉴스TV • ${new Date(item.pubDate).toLocaleTimeString()}`,
                            icon: 'fa-rss',
                            read: false,
                            saved: false,
                            source_url: item.link
                        });
                        totalCount++;
                    }
                } catch (err) {
                    console.warn(`Failed to fetch ${feed.category} news:`, err);
                }
            }
            
            if (newArticles.length > 0) {
                MOCK_DATA = [...newArticles, ...MOCK_DATA];
                saveData();
                if (!silent) {
                    this.renderArticles();
                    alert(`${totalCount}개의 분야별 최신 뉴스를 가져왔습니다!`);
                }
            } else {
                if (!silent) alert("새로운 뉴스가 없거나 이미 모두 가져왔습니다.");
            }
            
        } catch (error) {
            console.error("News fetch error:", error);
            if (!silent) alert("뉴스를 가져오는 데 실패했습니다.");
        } finally {
            if (btn && !silent) {
                btn.disabled = false;
                btn.innerHTML = '<i class="fas fa-sync-alt" style="margin-right: 5px;"></i> 뉴스 가져오기';
                btn.style.opacity = '1';
                btn.style.cursor = 'pointer';
            }
        }
    }

    deleteArticle(id) {
        MOCK_DATA = MOCK_DATA.filter(a => a.id !== id);
        saveData();
        
        if (this.currentArticle && this.currentArticle.id === id) {
            this.synth.cancel();
            this.isPlaying = false;
            this.currentArticle = null;
            if (this.progressTimer) clearInterval(this.progressTimer);
            this.closeFullPlayer();
            this.updatePlayBtnUI();
            
            if (this.currentTitle) this.currentTitle.textContent = "재생할 콘텐츠를 선택하세요";
            if (this.currentMeta) this.currentMeta.textContent = "-";
            if (this.progressFill) this.progressFill.style.width = "0%";
        }
        
        this.renderArticles();
    }

    toggleSaveArticle(id) {
        const article = MOCK_DATA.find(a => a.id === id);
        if (article) {
            article.saved = !article.saved;
            saveData();
            this.renderArticles();
        }
    }

    toggleExpand(card) {
        const isExpanded = card.classList.contains('expanded');
        document.querySelectorAll('.article-card.expanded').forEach(c => c.classList.remove('expanded'));
        if (!isExpanded) card.classList.add('expanded');
    }

    setupEventListeners() {
        this.playPauseBtn.onclick = (e) => { e.stopPropagation(); this.togglePlay(); };
        this.fullPlayPause.onclick = (e) => { e.stopPropagation(); this.togglePlay(); };
        
        if(this.skipBackBtn) this.skipBackBtn.onclick = (e) => { e.stopPropagation(); this.skipChunk(-1); };
        if(this.skipForwardBtn) this.skipForwardBtn.onclick = (e) => { e.stopPropagation(); this.skipChunk(1); };
        if(this.fullSkipBack) this.fullSkipBack.onclick = (e) => { e.stopPropagation(); this.skipChunk(-1); };
        if(this.fullSkipForward) this.fullSkipForward.onclick = (e) => { e.stopPropagation(); this.skipChunk(1); };
        
        this.speedBtn.onclick = (e) => { e.stopPropagation(); this.cycleSpeed(); };
        
        document.getElementById('player-bar').onclick = (e) => { if (!e.target.closest('button')) this.openFullPlayer(); };
        document.getElementById('close-full-player').onclick = () => this.closeFullPlayer();
        document.getElementById('view-mode-pc').onclick = (e) => this.setViewMode('pc', e.currentTarget);
        document.getElementById('view-mode-mobile').onclick = (e) => this.setViewMode('mobile', e.currentTarget);
        
        // Refresh & Reset Data Button
        const refreshBtn = document.getElementById('refresh-btn');
        if (refreshBtn) {
            refreshBtn.onclick = () => {
                if (confirm("모든 데이터를 초기화하고 기본 샘플 데이터로 되돌리시겠습니까?")) {
                    localStorage.removeItem('audiobox_data');
                    location.reload();
                }
            };
        }
        
        // Channel Routing Logic
        document.querySelectorAll('.channel-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                document.querySelectorAll('.channel-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                
                this.currentChannel = btn.dataset.channel;
                this.updateChannelUI();
                this.renderArticles();
            });
        });

        // Category Tab Logic (For News)
        document.querySelectorAll('.tab').forEach(tab => {
            tab.addEventListener('click', (e) => {
                document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
                tab.classList.add('active');
                this.currentCategory = tab.textContent;
                this.renderArticles();
            });
        });
        
        // Fetch News Logic
        const fetchBtn = document.getElementById('fetch-news-btn');
        if (fetchBtn) {
            fetchBtn.onclick = () => this.fetchRealNews();
        }

        // Quick AI Add Logic
        const quickAiBtn = document.getElementById('quick-ai-btn');
        if (quickAiBtn) {
            quickAiBtn.onclick = async () => {
                const urlInput = document.getElementById('quick-url-input');
                const url = urlInput.value.trim();
                if (!url) return alert("URL을 입력해주세요.");
                
                const originalHTML = quickAiBtn.innerHTML;
                quickAiBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 처리 중...';
                quickAiBtn.disabled = true;
                
                try {
                    let categoryName = this.currentChannel;
                    if (this.currentChannel === 'youtube') categoryName = '유튜브';
                    else if (this.currentChannel === 'stocks') categoryName = '증권';
                    else if (this.currentChannel === 'knowledge') categoryName = '지식';

                    const response = await fetch(API_BASE + "/summarize", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ url: url, category: categoryName })
                    });
                    
                    if (!response.ok) {
                        const err = await response.json();
                        throw new Error(err.detail || "서버 에러가 발생했습니다.");
                    }
                    
                    const data = await response.json();
                    
                    const newArticle = {
                        id: Date.now(),
                        channel: this.currentChannel,
                        category: categoryName,
                        title: data.title.replace(/\[.*?\]/g, '').trim(),
                        content: data.content,
                        meta: data.meta,
                        icon: this.currentChannel === 'youtube' ? 'fa-youtube' : (this.currentChannel === 'stocks' ? 'fa-chart-line' : 'fa-lightbulb'),
                        read: false
                    };
                    
                    MOCK_DATA.unshift(newArticle);
                    saveData();
                    this.renderArticles();
                    
                    urlInput.value = '';
                    alert("성공적으로 요약되어 항목에 추가되었습니다!");
                    
                } catch (e) {
                    console.error(e);
                    alert("요약 실패: " + e.message + "\\n\\n백엔드 서버가 켜져있는지 확인해주세요.");
                } finally {
                    quickAiBtn.innerHTML = originalHTML;
                    quickAiBtn.disabled = false;
                }
            };
        }

        // Save Channel Logic
        const saveChannelBtn = document.getElementById('save-channel-btn');
        const channelInput = document.getElementById('header-channel-input');
        if (saveChannelBtn && channelInput) {
            channelInput.addEventListener('input', () => this.renderFavoriteChannels());
            
            saveChannelBtn.onclick = () => {
                const handle = channelInput.value.trim();
                if (!handle) return alert("즐겨찾기할 채널 아이디를 입력해주세요.");
                
                if (!['stocks', 'knowledge', 'youtube'].includes(this.currentChannel)) return;
                
                let currentFavs = this.favoriteChannels[this.currentChannel] || [];
                
                if (currentFavs.includes(handle)) {
                    this.favoriteChannels[this.currentChannel] = currentFavs.filter(c => c !== handle);
                } else {
                    if (currentFavs.length >= 3) {
                        return alert("해당 카테고리의 즐겨찾기 채널은 최대 3개까지만 등록할 수 있습니다.");
                    }
                    this.favoriteChannels[this.currentChannel].push(handle);
                }
                saveData();
                this.renderFavoriteChannels();
            };
        }

        // Data Management Logic
        const clearBtn = document.getElementById('clear-category-btn');
        if (clearBtn) {
            clearBtn.onclick = () => {
                if (this.currentChannel === 'saved') {
                    if (confirm('보관함의 모든 항목을 삭제하시겠습니까?')) {
                        MOCK_DATA = MOCK_DATA.filter(a => !a.saved);
                        saveData();
                        this.renderArticles();
                    }
                } else {
                    if (confirm(`정말 현재 탭의 모든 항목을 삭제하시겠습니까? (보관함에 저장된 항목은 제외됩니다)`)) {
                        MOCK_DATA = MOCK_DATA.filter(a => a.channel !== this.currentChannel || a.saved);
                        saveData();
                        this.renderArticles();
                    }
                }
            };
        }

        const downloadBackupBtn = document.getElementById('download-backup-btn');
        if (downloadBackupBtn) {
            downloadBackupBtn.onclick = () => {
                const backupData = {
                    audiobox_data: MOCK_DATA,
                    favorite_channels: this.favoriteChannels
                };
                const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `audiobox_backup_${new Date().getTime()}.json`;
                a.click();
                URL.revokeObjectURL(url);
            };
        }

        const uploadBackupBtn = document.getElementById('upload-backup-btn');
        const backupFileInput = document.getElementById('backup-file-input');
        if (uploadBackupBtn && backupFileInput) {
            uploadBackupBtn.onclick = () => backupFileInput.click();
            backupFileInput.onchange = (e) => {
                const file = e.target.files[0];
                if (!file) return;
                const reader = new FileReader();
                reader.onload = (e) => {
                    try {
                        const data = JSON.parse(e.target.result);
                        if (data.audiobox_data && data.favorite_channels) {
                            MOCK_DATA = data.audiobox_data;
                            this.favoriteChannels = data.favorite_channels;
                            saveData();
                            this.renderArticles();
                            this.renderFavoriteChannels();
                            alert('데이터를 성공적으로 복원했습니다!');
                        } else {
                            alert('올바른 백업 파일이 아닙니다.');
                        }
                    } catch (err) {
                        alert('백업 파일을 읽는 중 오류가 발생했습니다.');
                    }
                };
                reader.readAsText(file);
                backupFileInput.value = '';
            };
        }

        // Close videos list
        document.getElementById('close-videos-list').onclick = () => {
            document.getElementById('header-videos-list').style.display = 'none';
        };

        // Header Channel Lookup Logic
        const headerLookupBtn = document.getElementById('header-lookup-btn');
        if (headerLookupBtn) {
            headerLookupBtn.onclick = async () => {
                const handleInput = document.getElementById('header-channel-input');
                const query = handleInput.value.trim();
                
                if (this.currentChannel === 'news') {
                    if (!query) return alert("검색할 뉴스 키워드를 입력해주세요.");
                    
                    const originalHTML = headerLookupBtn.innerHTML;
                    headerLookupBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
                    headerLookupBtn.disabled = true;
                    
                    try {
                        const response = await fetch(API_BASE + "/naver_news", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ query: query })
                        });
                        
                        if (!response.ok) {
                            const err = await response.json();
                            throw new Error(err.detail || "서버 에러가 발생했습니다.");
                        }
                        
                        const data = await response.json();
                        
                        if (!data.items || data.items.length === 0) {
                            alert("검색된 뉴스가 없습니다.");
                            return;
                        }
                        
                        // 날짜순으로 정렬 (최신순)
                        data.items.sort((a, b) => new Date(b.pubDate) - new Date(a.pubDate));
                        
                        const itemsToFetch = data.items.slice(0, 5); // 상위 5개만 가져오기
                        let count = 0;
                        const newArticles = [];

                        for (let i = 0; i < itemsToFetch.length; i++) {
                            const item = itemsToFetch[i];
                            headerLookupBtn.innerHTML = `<i class="fas fa-spinner fa-spin"></i> 요약(${count+1}/5)`;

                            try {
                                // 백엔드 요약 API 호출 (본문 전체 크롤링 및 요약)
                                const aiResponse = await fetch(API_BASE + "/summarize", {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({ url: item.link, category: "뉴스", full_content: true })
                                });

                                if (aiResponse.ok) {
                                    const aiData = await aiResponse.json();
                                    newArticles.push({
                                        id: Date.now() + (itemsToFetch.length - i),
                                        channel: 'news',
                                        category: '뉴스',
                                        title: aiData.title,
                                        content: aiData.content,
                                        meta: aiData.meta + " • 네이버 검색",
                                        icon: 'fa-newspaper',
                                        read: false,
                                        saved: false,
                                        source_url: aiData.source_url
                                    });
                                    count++;
                                } else {
                                    // 실패 시 스니펫이라도 추가
                                    const tempDiv = document.createElement("div");
                                    tempDiv.innerHTML = item.title;
                                    const cleanTitle = tempDiv.textContent || tempDiv.innerText || "";
                                    tempDiv.innerHTML = item.description;
                                    let cleanDesc = (tempDiv.textContent || tempDiv.innerText || "").replace(/[^가-힣ㄱ-ㅎㅏ-ㅣa-zA-Z0-9\s.,?!%'"()]/g, ' ').replace(/ {2,}/g, ' ');

                                    newArticles.push({
                                        id: Date.now() + (itemsToFetch.length - i),
                                        channel: 'news',
                                        category: '뉴스',
                                        title: cleanTitle.replace(/&quot;/g, '"').replace(/&apos;/g, "'"),
                                        content: cleanDesc,
                                        meta: new Date(item.pubDate).toLocaleDateString() + " • 검색 요약 실패",
                                        icon: 'fa-newspaper',
                                        read: false,
                                        saved: false,
                                        source_url: item.link
                                    });
                                    count++;
                                }
                            } catch (err) {
                                console.warn("Naver item summarize failed:", err);
                            }
                        }
                        
                        if (newArticles.length > 0) {
                            MOCK_DATA = [...newArticles, ...MOCK_DATA];
                        }
                        
                        saveData();
                        this.renderArticles();
                        handleInput.value = '';
                        alert(`${count}개의 검색 뉴스를 AI 브리핑으로 추가했습니다!`);
                        
                    } catch (e) {
                        alert("뉴스 검색 실패: " + e.message);
                    } finally {
                        headerLookupBtn.innerHTML = originalHTML;
                        headerLookupBtn.disabled = false;
                    }
                } else {
                    const handle = query;
                    if (!handle) return alert("채널 아이디(예: @3protv)를 입력해주세요.");
                    
                    const originalHTML = headerLookupBtn.innerHTML;
                    headerLookupBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
                    headerLookupBtn.disabled = true;
                    
                    try {
                        const response = await fetch(API_BASE + "/channel_videos", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ handle: handle })
                        });
                        
                        if (!response.ok) {
                            const err = await response.json();
                            throw new Error(err.detail || "서버 에러가 발생했습니다.");
                        }
                        
                        const data = await response.json();
                        const listWrapper = document.getElementById('header-videos-list');
                        const listContainer = document.getElementById('videos-list-container');
                        listContainer.innerHTML = '';
                        listWrapper.style.display = 'block';
                        
                        if (!data.videos || data.videos.length === 0) {
                            listContainer.innerHTML = '<div style="color: var(--text-secondary); font-size: 0.9rem;">최근 영상을 찾을 수 없습니다.</div>';
                            return;
                        }
                        
                        data.videos.forEach(video => {
                            const item = document.createElement('div');
                            item.style.cssText = 'padding: 10px; background: rgba(0,0,0,0.3); border-radius: 8px; cursor: pointer; transition: 0.2s; display: flex; align-items: center; gap: 10px; border: 1px solid transparent;';
                            item.onmouseover = () => { item.style.background = 'rgba(124,77,255,0.1)'; item.style.borderColor = 'var(--accent-color)'; };
                            item.onmouseout = () => { item.style.background = 'rgba(0,0,0,0.3)'; item.style.borderColor = 'transparent'; };
                            item.innerHTML = `<i class="fab fa-youtube" style="color: #ff0000; min-width: 20px;"></i><span style="font-size: 0.95rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--text-primary);">${video.title}</span>`;
                            
                            item.onclick = () => {
                                document.getElementById('quick-url-input').value = video.url;
                                document.getElementById('quick-ai-btn').click();
                                listWrapper.style.display = 'none'; // hide list after click
                            };
                            
                            listContainer.appendChild(item);
                        });
                        
                    } catch (e) {
                        alert("영상 불러오기 실패: " + e.message);
                    } finally {
                        headerLookupBtn.innerHTML = originalHTML;
                        headerLookupBtn.disabled = false;
                    }
                }
            };
        }

        // Modal Logic
        const addModal = document.getElementById('add-modal');
        const addTitleInput = document.getElementById('add-title');
        const addContentInput = document.getElementById('add-content');
        const addUrlInput = document.getElementById('add-url');
        
        document.getElementById('ai-summarize-btn').onclick = async () => {
            const url = addUrlInput.value.trim();
            if (!url) return alert("URL을 입력해주세요.");
            
            const btn = document.getElementById('ai-summarize-btn');
            const originalHTML = btn.innerHTML;
            btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 요약 중...';
            btn.disabled = true;
            
            try {
                let categoryName = this.currentChannel;
                if (this.currentChannel === 'youtube') categoryName = '유튜브';
                else if (this.currentChannel === 'stocks') categoryName = '증권';
                else if (this.currentChannel === 'knowledge') categoryName = '지식';
                else categoryName = '뉴스';

                const response = await fetch(API_BASE + "/summarize", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ url: url, category: categoryName })
                });
                
                if (!response.ok) {
                    const err = await response.json();
                    throw new Error(err.detail || "서버 에러가 발생했습니다.");
                }
                
                const data = await response.json();
                
                addTitleInput.value = data.title;
                addContentInput.value = data.content;
                
                alert("성공적으로 요약되었습니다! 내용을 확인하고 [현재 항목에 추가하기]를 눌러주세요.");
                
            } catch (e) {
                alert("요약 실패: " + e.message);
            } finally {
                btn.innerHTML = originalHTML;
                btn.disabled = false;
            }
        };

        document.getElementById('add-item-btn').onclick = () => {
            addModal.classList.remove('hidden');
        };
        
        document.getElementById('close-add-modal').onclick = () => {
            addModal.classList.add('hidden');
        };
        
        document.getElementById('add-submit-btn').onclick = () => {
            const title = addTitleInput.value.trim();
            const content = addContentInput.value.trim();
            
            if (!title || !content) {
                alert("제목과 내용을 모두 입력해주세요.");
                return;
            }
            
            // Remove emojis, markdown symbols, brackets, etc. Replace with a space to provide a pause (호흡) for TTS.
            const sanitizedContent = content.replace(/[^가-힣ㄱ-ㅎㅏ-ㅣa-zA-Z0-9\s.,?!%'"()]/g, ' ').replace(/ {2,}/g, ' ');
            
            let categoryName = "기타";
            let iconName = "fa-file-lines";
            
            if (this.currentChannel === 'youtube') { categoryName = "유튜브"; iconName = "fa-youtube"; }
            else if (this.currentChannel === 'stocks') { categoryName = "증권"; iconName = "fa-chart-pie"; }
            else if (this.currentChannel === 'knowledge') { categoryName = "지식"; iconName = "fa-book-open"; }
            else { categoryName = this.currentCategory !== '전체' ? this.currentCategory : "사회"; iconName = "fa-newspaper"; }
            
            const newArticle = {
                id: Date.now(),
                channel: this.currentChannel,
                category: categoryName,
                title: title,
                content: sanitizedContent,
                meta: "사용자 추가 • 방금 전",
                icon: iconName,
                read: false
            };
            
            MOCK_DATA.unshift(newArticle);
            saveData();
            this.renderArticles();
            
            addTitleInput.value = "";
            addContentInput.value = "";
            addModal.classList.add('hidden');
        };

        const settingsModal = document.getElementById('settings-modal');
        const profileBtn = document.getElementById('profile-btn');
        const headerSettingsBtn = document.getElementById('header-settings-btn');
        const closeSettingsBtn = document.getElementById('close-settings-modal');
        const saveSettingsBtn = document.getElementById('save-settings-btn');
        const addStockBtn = document.getElementById('add-stock-btn');
        const stockInput = document.getElementById('stock-input');

        const openSettings = () => {
            console.log('Opening settings...');
            this.loadSettingsToUI();
            if (settingsModal) {
                settingsModal.style.display = 'flex';
                settingsModal.classList.remove('hidden');
            }
        };

        if (profileBtn) profileBtn.onclick = openSettings;
        if (headerSettingsBtn) headerSettingsBtn.onclick = openSettings;

        if (closeSettingsBtn) {
            closeSettingsBtn.onclick = () => {
                settingsModal.style.display = 'none';
                settingsModal.classList.add('hidden');
            };
        }

        if (addStockBtn && stockInput) {
            addStockBtn.onclick = () => {
                const stock = stockInput.value.trim();
                if (stock && !this.userProfile.stockInterests.includes(stock)) {
                    this.userProfile.stockInterests.push(stock);
                    this.renderStockTags();
                    stockInput.value = '';
                }
            };
            stockInput.onkeypress = (e) => {
                if (e.key === 'Enter') addStockBtn.click();
            };
        }

        if (saveSettingsBtn) {
            saveSettingsBtn.onclick = () => {
                this.userProfile.name = document.getElementById('user-name-input').value.trim() || '사용자';
                this.userProfile.bibleMode = document.getElementById('bible-mode-select').value;
                
                const checkedCats = [];
                document.querySelectorAll('input[name="news-cat"]:checked').forEach(el => checkedCats.push(el.value));
                this.userProfile.newsInterests = checkedCats;
                
                localStorage.setItem('userProfile', JSON.stringify(this.userProfile));
                settingsModal.classList.add('hidden');
                alert('설정이 저장되었습니다!');
            };
        }

        // Morning Routine Listener
        const morningRoutineBtn = document.getElementById('morning-routine-btn');
        if (morningRoutineBtn) {
            morningRoutineBtn.onclick = () => this.startMorningRoutine();
        }
    }

    loadSettingsToUI() {
        document.getElementById('user-name-input').value = this.userProfile.name;
        document.getElementById('bible-mode-select').value = this.userProfile.bibleMode;
        
        document.querySelectorAll('input[name="news-cat"]').forEach(el => {
            el.checked = this.userProfile.newsInterests.includes(el.value);
        });
        
        this.renderStockTags();
    }

    renderStockTags() {
        const container = document.getElementById('stock-tags-container');
        if (!container) return;
        container.innerHTML = '';
        
        this.userProfile.stockInterests.forEach((stock, idx) => {
            const tag = document.createElement('div');
            tag.className = 'stock-tag';
            tag.innerHTML = `${stock} <i class="fas fa-times" data-idx="${idx}"></i>`;
            tag.querySelector('i').onclick = () => {
                this.userProfile.stockInterests.splice(idx, 1);
                this.renderStockTags();
            };
            container.appendChild(tag);
        });
    }

    async startMorningRoutine() {
        const routineBtn = document.getElementById('morning-routine-btn');
        const originalHTML = routineBtn.innerHTML;
        routineBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> 루틴 구성 중...';
        routineBtn.disabled = true;

        try {
            const playlist = await this.buildMorningPlaylist();
            
            if (playlist.length === 0) {
                alert('모닝 루틴을 구성할 콘텐츠가 없습니다.');
                return;
            }

            // Clear current list and add routine articles
            MOCK_DATA = MOCK_DATA.filter(a => a.channel !== 'routine');
            playlist.forEach(a => MOCK_DATA.unshift(a));
            
            this.currentChannel = 'routine';
            this.updateChannelUI();
            this.renderArticles();
            
            // Start playing the first item (Greeting)
            this.selectArticle(playlist[0]);
            
        } catch (e) {
            console.error(e);
            alert('모닝 루틴을 시작하는 중 오류가 발생했습니다.');
        } finally {
            routineBtn.innerHTML = originalHTML;
            routineBtn.disabled = false;
        }
    }

    async buildMorningPlaylist() {
        const playlist = [];
        const now = new Date();
        const baseId = Date.now(); // We will SUBTRACT from this to ensure order if sorted b-a
        const days = ['일요일','월요일','화요일','수요일','목요일','금요일','토요일'];
        
        // 1. Greeting (Highest ID -> Top)
        const greetingText = `좋은 아침입니다, ${this.userProfile.name}님. 오늘은 ${now.getFullYear()}년 ${now.getMonth()+1}월 ${now.getDate()}일 ${days[now.getDay()]}입니다. 당신을 위한 맞춤 모닝 루틴을 시작합니다.`;
        playlist.push({
            id: baseId + 1000,
            channel: 'routine',
            category: '인사',
            title: `${this.userProfile.name}님, 좋은 아침입니다!`,
            content: greetingText,
            meta: '모닝 루틴 • 1단계',
            icon: 'fa-sun',
            read: false
        });

        // 2. Bible
        let bibleProgress = JSON.parse(localStorage.getItem('bibleProgress')) || { bookId: 1, chapter: 1 };
        const book = BIBLE_META.find(b => b.id === bibleProgress.bookId);
        const verses = getChapter(bibleProgress.bookId, bibleProgress.chapter);
        
        if (verses) {
            playlist.push({
                id: baseId + 900,
                channel: 'routine',
                category: '성경',
                title: `오늘의 말씀: ${book.name} ${bibleProgress.chapter}장`,
                content: verses.map((v, i) => `[${i+1}] ${v}`).join('\n'),
                meta: '모닝 루틴 • 2단계',
                icon: 'fa-bible',
                read: false
            });
            // ... (progress update remains same)
            
            // Update progress for next time (simplified: just increment chapter)
            let nextChapter = bibleProgress.chapter + 1;
            let nextBookId = bibleProgress.bookId;
            if (nextChapter > book.chapters) {
                nextChapter = 1;
                nextBookId = (bibleProgress.bookId % 66) + 1;
            }
            localStorage.setItem('bibleProgress', JSON.stringify({ bookId: nextBookId, chapter: nextChapter }));
        }

        // 3. News
        // Fetch fresh news if needed
        await this.fetchRealNews(true); // silent fetch
        
        const interestedNews = MOCK_DATA.filter(a => a.channel === 'news' && this.userProfile.newsInterests.includes(a.category));
        // Take top 1 from each interested category
        const selectedNews = [];
        this.userProfile.newsInterests.forEach(cat => {
            const topNews = interestedNews.find(a => a.category === cat);
            if (topNews) selectedNews.push(topNews);
        });

        if (selectedNews.length > 0) {
            selectedNews.forEach((news, idx) => {
                playlist.push({
                    ...news,
                    id: baseId + 800 - idx,
                    channel: 'routine',
                    meta: `모닝 루틴 • 뉴스 브리핑`
                });
            });
        }

        // 4. Stocks
        if (this.userProfile.stockInterests.length > 0) {
            for (let i = 0; i < this.userProfile.stockInterests.length; i++) {
                const stockName = this.userProfile.stockInterests[i];
                try {
                    const response = await fetch(API_BASE + "/naver_news", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ query: `${stockName} 주가` })
                    });
                    const data = await response.json();
                    const item = data.items?.[0];
                    if (item) {
                        const tempDiv = document.createElement("div");
                        tempDiv.innerHTML = item.description;
                        const cleanDesc = (tempDiv.textContent || tempDiv.innerText || "").replace(/\s+/g, ' ').trim();

                        playlist.push({
                            id: baseId + 700 - i,
                            channel: 'routine',
                            category: '주식',
                            title: `관심 종목 소식: ${stockName}`,
                            content: cleanDesc,
                            meta: `모닝 루틴 • 주식 브리핑`,
                            icon: 'fa-chart-line',
                            read: false,
                            source_url: item.link
                        });
                    }
                } catch (err) {
                    console.warn(`Failed to fetch news for ${stockName}`, err);
                }
            }
        }

        // 5. Outro (Lowest ID -> Bottom)
        playlist.push({
            id: baseId - 1,
            channel: 'routine',
            category: '인사',
            title: '오늘도 활기찬 하루 되세요!',
            content: '이상으로 오늘의 모닝 루틴을 마칩니다. 오늘도 행복하고 보람찬 하루 보내시기 바랍니다. 감사합니다.',
            meta: '모닝 루틴 • 마무리',
            icon: 'fa-heart',
            read: false
        });

        return playlist;
    }

    setViewMode(mode, btn) {
        document.querySelectorAll('.view-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        document.body.classList.toggle('mobile-view', mode === 'mobile');
    }

    openFullPlayer() {
        if (this.currentArticle) this.fullPlayer.classList.remove('hidden');
    }

    closeFullPlayer() { this.fullPlayer.classList.add('hidden'); }

    prepareHighlighting(article, container) {
        if (!container) return;
        const text = article.content;
        let currentPos = 0;
        container.innerHTML = '';
        const els = [];
        
        const words = text.split(/(\s+)/);
        words.forEach(token => {
            if (token.trim() === '') {
                container.appendChild(document.createTextNode(token));
                currentPos += token.length;
            } else {
                const span = document.createElement('span');
                span.className = 'word';
                span.textContent = token;
                span.dataset.start = currentPos;
                span.dataset.end = currentPos + token.length;
                container.appendChild(span);
                els.push(span);
                currentPos += token.length;
            }
        });
        
        if (container === this.highlightContainer) this.fullWordEls = els;
        else this.listWordEls = els;
    }

    selectArticle(article) {
        if (this.currentArticle?.id === article.id) {
            this.togglePlay();
            return;
        }
        
        if (this.progressTimer) clearInterval(this.progressTimer);
        
        this.currentArticle = article;
        this.updatePlayerUI();
        
        this.fullTitle.textContent = article.title;
        this.fullCategory.textContent = article.category;
        
        if (this.fullSourceLink) {
            if (article.source_url) {
                this.fullSourceLink.href = article.source_url;
                this.fullSourceLink.style.display = 'inline-flex';
            } else {
                this.fullSourceLink.style.display = 'none';
            }
        }
        
        this.prepareHighlighting(article, this.highlightContainer);
        
        const listBody = document.getElementById(`body-${article.id}`);
        if(listBody) this.prepareHighlighting(article, listBody);
        
        this.startPlayback(article.content);
        this.updateCardUI(article.id);
        
        const playerBar = document.getElementById('player-bar');
        if (playerBar) playerBar.classList.add('active');
        
        this.openFullPlayer();
    }

    startPlayback(text) {
        if (this.synth.speaking || this.synth.paused) {
            this.synth.cancel();
        }
        if (this.synth.paused) this.synth.resume();
        
        const words = text.split(/(\s+)/);
        this.chunks = [];
        let currentChunk = "";
        
        for (let i = 0; i < words.length; i++) {
            currentChunk += words[i];
            if (words[i].trim() !== '' && /[.!?]+$/.test(words[i])) {
                if (i + 1 >= words.length || words[i+1].trim() === '') {
                    if (i + 1 < words.length) {
                        currentChunk += words[i+1];
                        i++;
                    }
                    this.chunks.push(currentChunk);
                    currentChunk = "";
                }
            }
        }
        if (currentChunk.trim().length > 0) {
            this.chunks.push(currentChunk);
        }

        this.currentChunkIndex = 0;
        this.chunkStartPos = 0;
        this.updateUI(0);
        
        const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
        if (isIOS) {
            this.playNextChunk();
        } else {
            setTimeout(() => this.playNextChunk(), 50);
        }
    }

    playNextChunk() {
        if (this.currentChunkIndex >= this.chunks.length) {
            this.isPlaying = false;
            if (this.progressTimer) clearInterval(this.progressTimer);
            this.updateUI(this.currentArticle.content.length);
            
            // Mark as read and save
            const target = MOCK_DATA.find(a => a.id === this.currentArticle.id);
            if (target) {
                target.read = true;
                saveData();
            }
            this.updateCardUI(this.currentArticle.id);
            
            const filteredData = this.getFilteredData();
            const currentIndex = filteredData.findIndex(a => a.id === this.currentArticle?.id);
            if (currentIndex !== -1 && currentIndex < filteredData.length - 1) {
                const nextArticle = filteredData[currentIndex + 1];
                setTimeout(() => this.selectArticle(nextArticle), 1500);
            } else {
                this.updatePlayBtnUI();
                setTimeout(() => this.closeFullPlayer(), 1000);
            }
            return;
        }

        const chunkText = this.chunks[this.currentChunkIndex];
        const utterance = new SpeechSynthesisUtterance(chunkText);
        utterance.lang = 'ko-KR';
        if (this.targetVoice) utterance.voice = this.targetVoice;
        utterance.rate = this.speed;

        utterance.onstart = () => {
            this.isPlaying = true;
            this.updatePlayBtnUI();
            this.startTimer(chunkText.length);
        };

        utterance.onboundary = (event) => {
            this.exactPos = this.chunkStartPos + event.charIndex;
        };

        utterance.onend = () => {
            if (this.progressTimer) clearInterval(this.progressTimer);
            this.chunkStartPos += chunkText.length;
            this.currentChunkIndex++;
            this.playNextChunk();
        };

        utterance.onerror = (e) => {
            if (e.error !== 'interrupted' && e.error !== 'canceled') {
                this.isPlaying = false;
                this.updatePlayBtnUI();
                if (this.progressTimer) clearInterval(this.progressTimer);
            }
        };

        this.synth.speak(utterance);
    }

    startTimer(chunkLength) {
        if (this.progressTimer) clearInterval(this.progressTimer);
        this.chunkStartTime = Date.now();
        this.elapsedBeforePause = 0;
        this.exactPos = -1;
        
        const charsPerSecond = 7.5 * this.speed;
        const estimatedDurationMs = (chunkLength / charsPerSecond) * 1000;
        
        this.progressTimer = setInterval(() => {
            if (!this.isPlaying) return;
            
            let currentPos;
            if (this.exactPos !== -1) {
                currentPos = this.exactPos;
            } else {
                const totalElapsed = this.elapsedBeforePause + (Date.now() - this.chunkStartTime);
                const ratio = Math.min(totalElapsed / estimatedDurationMs, 1);
                currentPos = this.chunkStartPos + (chunkLength * ratio);
            }
            this.updateUI(currentPos);
        }, 100);
    }

    updateUI(pos) {
        const total = this.currentArticle.content.length;
        const progress = (pos / total) * 100;
        if (this.progressFill) this.progressFill.style.width = `${Math.min(progress, 100)}%`;
        if (this.fullProgressFill) this.fullProgressFill.style.width = `${Math.min(progress, 100)}%`;
        
        this.syncHighlight(pos, this.fullWordEls);
        this.syncHighlight(pos, this.listWordEls);
    }

    syncHighlight(pos, els) {
        if (!els) return;
        let active = null;
        els.forEach(el => {
            const start = parseInt(el.dataset.start);
            const end = parseInt(el.dataset.end);
            const isH = pos >= start && pos <= end;
            el.classList.toggle('highlight', isH);
            if (isH) active = el;
        });
        
        if (!active && els.length > 0) {
            for (let i = els.length - 1; i >= 0; i--) {
                if (pos >= parseInt(els[i].dataset.start)) {
                    els[i].classList.add('highlight');
                    active = els[i];
                    break;
                }
            }
        }
        
        if (active && els === this.fullWordEls) {
            active.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
    }

    togglePlay() {
        if (!this.currentArticle) return;
        if (this.isPlaying) {
            this.synth.pause();
            this.isPlaying = false;
            this.elapsedBeforePause += Date.now() - this.chunkStartTime;
            if (this.progressTimer) clearInterval(this.progressTimer);
        } else {
            if (this.synth.paused) {
                this.synth.resume();
                this.isPlaying = true;
                this.chunkStartTime = Date.now(); 
                this.startTimer(this.chunks[this.currentChunkIndex].length); 
            } else if (this.exactPos !== -1 && this.currentChunkIndex < this.chunks.length) {
                this.playNextChunk();
            } else {
                this.startPlayback(this.currentArticle.content);
            }
        }
        this.updatePlayBtnUI();
        this.updateCardUI(this.currentArticle.id);
    }
    
    skipChunk(direction) {
        if (!this.currentArticle) return;
        
        const wasPlaying = this.isPlaying;
        if (this.synth.speaking || this.synth.paused) {
            this.synth.cancel();
        }
        if (this.synth.paused) this.synth.resume(); // clear queue
        
        this.isPlaying = false;
        if (this.progressTimer) clearInterval(this.progressTimer);
        
        this.currentChunkIndex += direction;
        if (this.currentChunkIndex < 0) this.currentChunkIndex = 0;
        if (this.currentChunkIndex >= this.chunks.length) this.currentChunkIndex = this.chunks.length - 1;

        let newStart = 0;
        for(let i=0; i<this.currentChunkIndex; i++) newStart += this.chunks[i].length;
        this.chunkStartPos = newStart;
        this.exactPos = this.chunkStartPos;
        this.elapsedBeforePause = 0;
        
        this.updateUI(this.chunkStartPos);
        
        if (wasPlaying) {
            const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
            if (isIOS) {
                this.playNextChunk();
            } else {
                setTimeout(() => this.playNextChunk(), 50);
            }
        }
    }

    updatePlayBtnUI() {
        const icon = this.isPlaying ? '<i class="fas fa-pause"></i>' : '<i class="fas fa-play"></i>';
        if (this.playPauseBtn) this.playPauseBtn.innerHTML = icon;
        if (this.fullPlayPause) this.fullPlayPause.innerHTML = icon;
    }

    updatePlayerUI() {
        this.currentTitle.textContent = this.currentArticle.title;
        this.currentMeta.textContent = this.currentArticle.meta;
    }

    updateCardUI(id) {
        document.querySelectorAll('.article-card').forEach(card => {
            const cardId = parseInt(card.dataset.id);
            const isP = cardId === id;
            card.classList.toggle('playing', isP);
            
            const article = MOCK_DATA.find(a => a.id === cardId);
            if (article && article.read) {
                card.classList.add('read');
            } else {
                card.classList.remove('read');
            }

            const icon = card.querySelector('.play-indicator i');
            if (icon) icon.className = isP && this.isPlaying ? 'fas fa-pause' : 'fas fa-play';
        });
    }

    cycleSpeed() {
        const speeds = [1.0, 1.2, 1.5, 2.0];
        this.speed = speeds[(speeds.indexOf(this.speed) + 1) % speeds.length];
        this.speedBtn.textContent = `${this.speed.toFixed(1)}x`;
        if (this.isPlaying) {
            if (this.synth.speaking || this.synth.paused) this.synth.cancel();
            if (this.synth.paused) this.synth.resume();
            
            const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
            if (isIOS) {
                this.playNextChunk();
            } else {
                setTimeout(() => this.playNextChunk(), 50);
            }
        }
    }
}

async function initializeApp() {
    try {
        const response = await fetch(API_BASE + "/data");
        const data = await response.json();
        
        if (data.hasData) {
            MOCK_DATA = data.audiobox_data;
            localStorage.setItem('audiobox_data', JSON.stringify(MOCK_DATA));
            localStorage.setItem('favoriteChannels', JSON.stringify(data.favorite_channels));
        } else {
            // First time migrating PC to backend
            const localAudioData = JSON.parse(localStorage.getItem('audiobox_data')) || [];
            let localFavs = JSON.parse(localStorage.getItem('favoriteChannels'));
            if (!localFavs || Array.isArray(localFavs)) localFavs = { stocks: [], knowledge: [], youtube: [] };
            
            MOCK_DATA = localAudioData;
            await fetch(API_BASE + "/data", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    audiobox_data: localAudioData,
                    favorite_channels: localFavs
                })
            });
        }
    } catch (e) {
        console.error("Failed to load data from server. Using local storage as fallback.", e);
        MOCK_DATA = JSON.parse(localStorage.getItem('audiobox_data')) || [];
    }
    window.audioPlayer = new AudioPlayer();
}

document.addEventListener('DOMContentLoaded', initializeApp);
