import os
import json
import re
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
import requests
from bs4 import BeautifulSoup
from youtube_transcript_api import YouTubeTranscriptApi
import google.generativeai as genai
from dotenv import load_dotenv
import yt_dlp

# 환경 변수 로드 (.env 파일에서 API 키 가져오기)
load_dotenv()

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")
if GEMINI_API_KEY and GEMINI_API_KEY != "your_gemini_api_key_here":
    genai.configure(api_key=GEMINI_API_KEY)

app = FastAPI()

# 로컬 프론트엔드에서 API를 호출할 수 있도록 CORS 허용
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

class SummarizeRequest(BaseModel):
    url: str
    category: str
    full_content: bool = False

class ChannelRequest(BaseModel):
    handle: str

class NaverNewsRequest(BaseModel):
    query: str

DATA_FILE = "data.json"

class SyncData(BaseModel):
    audiobox_data: list
    favorite_channels: dict

@app.get("/api/data")
async def get_data():
    if os.path.exists(DATA_FILE):
        with open(DATA_FILE, 'r', encoding='utf-8') as f:
            data = json.load(f)
            return {"hasData": True, "audiobox_data": data.get("audiobox_data", []), "favorite_channels": data.get("favorite_channels", {})}
    return {"hasData": False, "audiobox_data": [], "favorite_channels": {}}

@app.post("/api/data")
async def save_data(req: SyncData):
    data = {
        "audiobox_data": req.audiobox_data,
        "favorite_channels": req.favorite_channels
    }
    with open(DATA_FILE, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    return {"status": "success"}

def get_youtube_transcript(url: str) -> tuple[str, str]:
    """유튜브 URL에서 비디오 ID를 추출하고 자막을 가져옵니다."""
    try:
        video_id = None
        if "v=" in url:
            video_id = url.split("v=")[1].split("&")[0]
        elif "youtu.be/" in url:
            video_id = url.split("youtu.be/")[1].split("?")[0]
            
        if not video_id:
            raise ValueError("유효하지 않은 유튜브 URL입니다.")

        transcript_list = YouTubeTranscriptApi().list(video_id)
        try:
            transcript = transcript_list.find_transcript(['ko'])
        except:
            # Get any available transcript and translate to ko
            transcript = list(transcript_list)[0]
            if transcript.language_code != 'ko':
                transcript = transcript.translate('ko')
            
        transcript_data = transcript.fetch()
        text = " ".join([t.text if hasattr(t, 'text') else t.get('text', '') for t in transcript_data])
        
        # 영상 제목 추출
        response = requests.get(f"https://www.youtube.com/watch?v={video_id}")
        soup = BeautifulSoup(response.text, "html.parser")
        title = soup.title.string.replace(" - YouTube", "") if soup.title else "유튜브 영상"
        
        return title, text
    except Exception as e:
        raise Exception(f"유튜브 자막을 가져올 수 없습니다. 자막이 없는 영상일 수 있습니다. ({str(e)})")

def get_webpage_text(url: str) -> tuple[str, str]:
    """일반 웹페이지(뉴스, 블로그 등)에서 텍스트 본문을 추출합니다."""
    try:
        headers = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
        }
        response = requests.get(url, headers=headers, timeout=10)
        response.raise_for_status()
        
        soup = BeautifulSoup(response.text, "html.parser")
        title = soup.title.string if soup.title else "웹문서"
        
        # 뉴스 사이트 본문 추출 최적화 (p, div, article 등)
        for script in soup(["script", "style"]):
            script.decompose()

        # 주요 본문 컨테이너 후보들
        text_elements = []
        # 1. article 태그 우선
        article = soup.find('article')
        if article:
            text_elements = article.find_all(['p', 'div'])
        else:
            # 2. 일반적인 뉴스 본문 div 클래스나 p 태그
            text_elements = soup.find_all(['p', 'div'])

        paragraphs = []
        for el in text_elements:
            t = el.get_text().strip()
            # 너무 짧거나 광고성 문구 제외 (어느 정도 길고 한글이 포함된 것)
            if len(t) > 20 and any(ord('가') <= ord(c) <= ord('힣') for c in t):
                paragraphs.append(t)
        
        # 중복 제거 및 결합
        seen = set()
        unique_paragraphs = []
        for p in paragraphs:
            if p not in seen:
                unique_paragraphs.append(p)
                seen.add(p)
        
        text = "\n".join(unique_paragraphs)
        
        if not text or len(text) < 100:
            # 실패 시 바디 전체 텍스트 (최후의 수단)
            text = soup.body.get_text(separator=' ', strip=True)
            
        return title, text
    except Exception as e:
        raise Exception(f"웹페이지 본문을 가져올 수 없습니다. 접근이 차단된 사이트일 수 있습니다. ({str(e)})")

@app.post("/api/summarize")
async def summarize_content(req: SummarizeRequest):
    if not GEMINI_API_KEY or GEMINI_API_KEY == "your_gemini_api_key_here":
        raise HTTPException(status_code=500, detail="백엔드 서버에 제미나이(Gemini) API 키가 설정되지 않았습니다. backend/.env 파일을 확인해주세요.")
        
    try:
        # 1. URL 종류에 따라 본문 텍스트 추출
        if "youtube.com" in req.url or "youtu.be" in req.url:
            title, source_text = get_youtube_transcript(req.url)
        else:
            title, source_text = get_webpage_text(req.url)
            
        # 텍스트 길이 제한 (토큰 초과 방지)
        source_text = source_text[:20000]
        
        if not source_text or len(source_text) < 50:
            raise ValueError("추출된 텍스트가 너무 짧습니다. 다른 URL을 시도해주세요.")
        
        if req.full_content:
            summarized_text = source_text
        else:
            # 2. 제미나이 AI에 요약 요청 (속도와 안정성을 위해 gemini-3.5-flash 사용)
            model = genai.GenerativeModel('gemini-3.5-flash')
            
            prompt = f"""
            당신은 오디오북/라디오 뉴스 아나운서의 브리핑 원고를 작성하는 전문 AI입니다.
            다음 제공된 원본 텍스트를 분석하고, 귀로 들었을 때 자연스럽고 호흡이 편안한 스크립트로 요약 및 재구성해주세요.
            
            [카테고리: {req.category}]
            
            규칙:
            1. 분량은 아나운서가 2~3분 내외로 읽을 수 있는 충분한 분량(공백 포함 약 1000~1500자)으로 상세하게 작성하세요.
            2. 특수기호나 이모티콘은 오디오 재생에 방해되므로 절대 사용하지 마세요. (마침표, 쉼표, 물음표만 허용)
            3. 문장은 '~했습니다.', '~입니다.'와 같이 자연스러운 구어체/경어체로 작성하세요.
            4. 원문의 핵심 정보를 하나도 빠뜨리지 말고 조리 있게 설명하세요.
            5. 오직 요약된 본문 텍스트만 출력하세요. (제목이나 도입부 인사말, 부연 설명 등은 제외)
            
            [원본 텍스트]
            {source_text}
            """
            
            response = model.generate_content(prompt)
            summarized_text = response.text.strip()
        
        # 오디오 재생을 위한 텍스트 정제 (마크다운 기호 제거)
        
        # 오디오 재생을 위한 텍스트 정제 (마크다운 기호 제거)
        summarized_text = re.sub(r'[\*\#\[\]\(\)\_\-]', ' ', summarized_text)
        summarized_text = re.sub(r'\s{2,}', ' ', summarized_text).strip()
        
        return {
            "title": f"[{'원문' if req.full_content else 'AI 요약'}] {title}",
            "content": summarized_text,
            "meta": f"{'원본 텍스트' if req.full_content else 'Gemini 1.5 Flash'} • {req.category} 상세 브리핑",
            "source_url": req.url
        }
        
    except Exception as e:
        print(f"Error during summarization: {str(e)}")
        raise HTTPException(status_code=400, detail=str(e))

@app.post("/api/channel_videos")
async def get_channel_videos(req: ChannelRequest):
    url = req.handle.strip()
    if not url.startswith("http"):
        if not url.startswith("@"):
            url = "@" + url
        url = f"https://www.youtube.com/{url}/videos"
        
    try:
        ydl_opts = {'extract_flat': True, 'playlistend': 5, 'quiet': True}
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(url, download=False)
            
            videos = []
            for e in info.get('entries', []):
                videos.append({
                    "id": e['id'],
                    "title": e['title'],
                    "url": f"https://www.youtube.com/watch?v={e['id']}"
                })
            
            return {"videos": videos, "channel": info.get('title', req.handle)}
    except Exception as e:
        print(f"Error fetching channel videos: {str(e)}")
        raise HTTPException(status_code=400, detail=f"채널 정보를 가져올 수 없습니다. 아이디를 확인해주세요. ({str(e)})")

@app.post("/api/naver_news")
async def get_naver_news(req: NaverNewsRequest):
    client_id = os.getenv("NAVER_CLIENT_ID")
    client_secret = os.getenv("NAVER_CLIENT_SECRET")
    
    if not client_id or not client_secret:
        raise HTTPException(status_code=400, detail="네이버 API 키가 설정되지 않았습니다. (.env 파일에 NAVER_CLIENT_ID, NAVER_CLIENT_SECRET 추가 필요)")
        
    url = f"https://openapi.naver.com/v1/search/news.json?query={req.query}&display=10&sort=date"
    headers = {
        "X-Naver-Client-Id": client_id,
        "X-Naver-Client-Secret": client_secret
    }
    
    response = requests.get(url, headers=headers)
    if response.status_code == 200:
        return response.json()
    else:
        raise HTTPException(status_code=response.status_code, detail="네이버 뉴스 검색에 실패했습니다.")
