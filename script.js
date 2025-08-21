
// DOM 요소들
const dateInput = document.getElementById('meal-date');
const searchBtn = document.getElementById('search-btn');
const loadingDiv = document.getElementById('loading');
const mealInfoDiv = document.getElementById('meal-info');
const errorDiv = document.getElementById('error-message');

// 좋아하는 메뉴 저장용 로컬 스토리지
let likedMeals = JSON.parse(localStorage.getItem('likedMeals') || '[]');

// 오늘 날짜를 기본값으로 설정
const today = new Date();
const todayString = today.toISOString().split('T')[0];
dateInput.value = todayString;

// 이벤트 리스너 설정
searchBtn.addEventListener('click', searchMealInfo);
dateInput.addEventListener('keypress', function(e) {
    if (e.key === 'Enter') {
        searchMealInfo();
    }
});

// 페이지 로드 시 오늘 급식 정보 자동 조회
window.addEventListener('load', () => {
    searchMealInfo();
    displayLikedMeals();
});

function displayLikedMeals() {
    const likedMealsDiv = document.getElementById('liked-meals-list');
    
    if (likedMeals.length === 0) {
        likedMealsDiv.innerHTML = '<div class="no-liked-meals">아직 좋아하는 메뉴가 없습니다.</div>';
        return;
    }
    
    const recentLiked = likedMeals.slice(-5); // 최근 5개만 표시
    likedMealsDiv.innerHTML = recentLiked.map(mealId => {
        const parts = mealId.split('-');
        // YYYY-MM-DD 형식으로 재구성
        const date = `${parts[0]}-${parts[1]}-${parts[2]}`;
        const mealType = parts.slice(3, -1).join('-'); // 마지막 index 제외한 나머지
        return `<div class="liked-meal-item">❤️ ${formatDate(date)} - ${mealType}</div>`;
    }).join('');
}

async function searchMealInfo() {
    const selectedDate = dateInput.value;
    
    if (!selectedDate) {
        alert('날짜를 선택해주세요.');
        return;
    }
    
    // 날짜 형식 변환 (YYYY-MM-DD → YYYYMMDD)
    const formattedDate = selectedDate.replace(/-/g, '');
    
    showLoading();
    hideError();
    
    try {
        const mealData = await fetchMealData(formattedDate);
        displayMealInfo(mealData, selectedDate);
    } catch (error) {
        console.error('급식 정보 조회 실패:', error);
        showError();
    }
}

async function fetchMealData(date) {
    const ATPT_OFCDC_SC_CODE = 'J10'; // 경기도교육청
    const SD_SCHUL_CODE = '7530475'; // 성안고등학교
    
    const url = `https://open.neis.go.kr/hub/mealServiceDietInfo?ATPT_OFCDC_SC_CODE=${ATPT_OFCDC_SC_CODE}&SD_SCHUL_CODE=${SD_SCHUL_CODE}&MLSV_YMD=${date}`;
    
    try {
        // 여러 CORS 프록시를 시도
        const proxies = [
            `https://cors-anywhere.herokuapp.com/${url}`,
            `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(url)}`,
            `https://api.allorigins.win/get?url=${encodeURIComponent(url)}`
        ];
        
        let xmlData = null;
        
        for (const proxyUrl of proxies) {
            try {
                const response = await fetch(proxyUrl);
                
                if (!response.ok) {
                    continue;
                }
                
                if (proxyUrl.includes('allorigins.win')) {
                    const data = await response.json();
                    xmlData = data.contents;
                } else {
                    xmlData = await response.text();
                }
                
                if (xmlData) {
                    break;
                }
            } catch (proxyError) {
                console.log(`프록시 ${proxyUrl} 실패:`, proxyError);
                continue;
            }
        }
        
        if (!xmlData) {
            throw new Error('모든 프록시 서비스에서 데이터를 가져올 수 없습니다.');
        }
        
        return parseXMLData(xmlData);
    } catch (error) {
        console.error('데이터 fetch 실패:', error);
        throw error;
    }
}

function parseXMLData(xmlString) {
    try {
        const parser = new DOMParser();
        const xmlDoc = parser.parseFromString(xmlString, 'text/xml');
        
        // XML 파싱 에러 확인
        const parseError = xmlDoc.getElementsByTagName('parsererror');
        if (parseError.length > 0) {
            throw new Error('XML 파싱 실패');
        }
        
        // NEIS API 구조: mealServiceDietInfo > head 와 row 확인
        const mealServiceDietInfo = xmlDoc.getElementsByTagName('mealServiceDietInfo');
        
        if (mealServiceDietInfo.length === 0) {
            // 최상위 RESULT 확인 (에러 응답)
            const resultElements = xmlDoc.getElementsByTagName('RESULT');
            if (resultElements.length > 0) {
                const errorCode = resultElements[0].getElementsByTagName('CODE')[0]?.textContent;
                const errorMessage = resultElements[0].getElementsByTagName('MESSAGE')[0]?.textContent;
                
                if (errorCode !== 'INFO-000') {
                    throw new Error(`API 오류: ${errorMessage || '알 수 없는 오류'}`);
                }
            }
            throw new Error('급식 데이터 구조를 찾을 수 없습니다.');
        }
        
        // head 정보 확인
        const head = mealServiceDietInfo[0].getElementsByTagName('head')[0];
        if (head) {
            const listTotalCount = head.getElementsByTagName('list_total_count')[0]?.textContent;
            const resultCode = head.getElementsByTagName('RESULT')[0]?.getElementsByTagName('CODE')[0]?.textContent;
            const resultMessage = head.getElementsByTagName('RESULT')[0]?.getElementsByTagName('MESSAGE')[0]?.textContent;
            
            console.log('API 응답 정보:', {
                totalCount: listTotalCount,
                resultCode: resultCode,
                resultMessage: resultMessage
            });
            
            // list_total_count가 0이면 데이터가 없음
            if (listTotalCount === '0') {
                return []; // 빈 배열 반환하여 '급식 정보가 없습니다' 메시지 표시
            }
            
            // 에러 코드 확인
            if (resultCode && resultCode !== 'INFO-000') {
                throw new Error(`API 오류: ${resultMessage || '알 수 없는 오류'}`);
            }
        }
        
        // row 데이터 파싱
        const rows = mealServiceDietInfo[0].getElementsByTagName('row');
        const mealData = [];
        
        for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            
            const mealInfo = {
                schoolName: getElementText(row, 'SCHUL_NM'),
                mealType: getElementText(row, 'MMEAL_SC_NM'),
                mealDate: getElementText(row, 'MLSV_YMD'),
                menu: getElementText(row, 'DDISH_NM'),
                originInfo: getElementText(row, 'ORPLC_INFO'),
                calories: getElementText(row, 'CAL_INFO'),
                nutritionInfo: getElementText(row, 'NTR_INFO')
            };
            
            // 메뉴가 있는 경우만 추가
            if (mealInfo.menu && mealInfo.menu.trim()) {
                mealData.push(mealInfo);
            }
        }
        
        return mealData;
    } catch (error) {
        console.error('XML 파싱 중 오류:', error);
        throw error;
    }
}

function getElementText(parent, tagName) {
    const element = parent.getElementsByTagName(tagName)[0];
    return element ? element.textContent.trim() : '';
}

function parseNutritionInfo(nutritionText) {
    const nutrition = {
        carbohydrate: 0,
        protein: 0,
        fat: 0,
        other: []
    };
    
    if (!nutritionText) {
        console.log('영양 정보가 없습니다.');
        return nutrition;
    }
    
    console.log('원본 영양 정보:', nutritionText);
    
    // NEIS API에서 제공하는 영양정보는 보통 * 또는 | 로 구분됨
    const separators = ['*', '|', '/'];
    let items = [];
    
    for (const separator of separators) {
        if (nutritionText.includes(separator)) {
            items = nutritionText.split(separator).map(item => item.trim());
            break;
        }
    }
    
    // 구분자가 없는 경우 전체를 하나의 항목으로 처리
    if (items.length === 0) {
        items = [nutritionText.trim()];
    }
    
    console.log('파싱된 영양 정보 항목들:', items);
    
    items.forEach(item => {
        const cleanItem = item.replace(/[()]/g, '').trim();
        
        // 탄수화물 매칭 (다양한 표현 고려)
        if (/탄수화물|carbohydrate/i.test(cleanItem)) {
            const match = cleanItem.match(/(\d+(?:\.\d+)?)/);
            if (match) {
                nutrition.carbohydrate = parseFloat(match[1]);
                console.log('탄수화물:', nutrition.carbohydrate);
            }
        }
        // 단백질 매칭
        else if (/단백질|protein/i.test(cleanItem)) {
            const match = cleanItem.match(/(\d+(?:\.\d+)?)/);
            if (match) {
                nutrition.protein = parseFloat(match[1]);
                console.log('단백질:', nutrition.protein);
            }
        }
        // 지방 매칭
        else if (/지방|fat/i.test(cleanItem)) {
            const match = cleanItem.match(/(\d+(?:\.\d+)?)/);
            if (match) {
                nutrition.fat = parseFloat(match[1]);
                console.log('지방:', nutrition.fat);
            }
        }
        // 기타 영양소
        else if (cleanItem && cleanItem.length > 0) {
            nutrition.other.push(cleanItem);
        }
    });
    
    console.log('최종 파싱 결과:', nutrition);
    return nutrition;
}

function extractCalories(caloriesText) {
    if (!caloriesText) return 0;
    const match = caloriesText.match(/(\d+(?:\.\d+)?)/);
    return match ? parseFloat(match[1]) : 0;
}

function calculateTotalCalories(mealData) {
    return mealData.reduce((total, meal) => {
        return total + extractCalories(meal.calories);
    }, 0);
}

function toggleLikeMeal(mealId) {
    const index = likedMeals.indexOf(mealId);
    if (index > -1) {
        likedMeals.splice(index, 1);
    } else {
        likedMeals.push(mealId);
    }
    localStorage.setItem('likedMeals', JSON.stringify(likedMeals));
    
    // 하트 버튼 업데이트
    const heartBtn = document.querySelector(`[data-meal-id="${mealId}"]`);
    if (heartBtn) {
        updateHeartButton(heartBtn, mealId);
    }
    
    // 좋아하는 메뉴 목록 업데이트
    displayLikedMeals();
}

function updateHeartButton(btn, mealId) {
    if (likedMeals.includes(mealId)) {
        btn.textContent = '❤️';
        btn.classList.add('liked');
        btn.classList.remove('not-liked');
    } else {
        btn.textContent = '🤍';
        btn.classList.add('not-liked');
        btn.classList.remove('liked');
    }
}

function displayMealInfo(mealData, selectedDate) {
    hideLoading();
    
    if (!mealData || mealData.length === 0) {
        mealInfoDiv.innerHTML = `
            <div class="no-meal">
                <h3>${formatDate(selectedDate)}에 급식 정보가 없습니다.</h3>
                <p>주말이나 공휴일에는 급식이 제공되지 않을 수 있습니다.</p>
            </div>
        `;
        return;
    }
    
    const totalCalories = calculateTotalCalories(mealData);
    const recommendedCalories = 2000; // 성인 기준 권장 칼로리
    const caloriesPercentage = Math.min((totalCalories / recommendedCalories) * 100, 100);
    
    let html = `
        <h2>${formatDate(selectedDate)} 급식 정보</h2>
        
        <div class="daily-summary">
            <h3>📊 하루 총 섭취 칼로리</h3>
            <div class="calories-chart">
                <div class="calories-bar">
                    <div class="calories-fill" style="width: ${caloriesPercentage}%"></div>
                    <div class="calories-text">${totalCalories}kcal / ${recommendedCalories}kcal (${Math.round(caloriesPercentage)}%)</div>
                </div>
                <p style="margin-top: 10px; font-size: 0.9rem;">권장 일일 칼로리 대비 섭취량</p>
            </div>
        </div>
    `;
    
    mealData.forEach((meal, index) => {
        const mealIcon = getMealIcon(meal.mealType);
        const cleanMenu = cleanMenuText(meal.menu);
        const cleanCalories = meal.calories.replace(/[()]/g, '');
        const nutrition = parseNutritionInfo(meal.nutritionInfo);
        const mealId = `${selectedDate}-${meal.mealType}-${index}`;
        const isLiked = likedMeals.includes(mealId);
        
        html += `
            <div class="meal-card">
                <div class="meal-header">
                    <h3><span class="meal-icon">${mealIcon}</span>${meal.mealType}</h3>
                    <button class="heart-btn ${isLiked ? 'liked' : 'not-liked'}" 
                            data-meal-id="${mealId}" 
                            onclick="toggleLikeMeal('${mealId}')">
                        ${isLiked ? '❤️' : '🤍'}
                    </button>
                </div>
                <div class="meal-menu">
                    ${cleanMenu.split('<br>').map(item => `<p>• ${item}</p>`).join('')}
                </div>
                ${meal.calories ? `<div class="cal-info">🔥 칼로리: ${cleanCalories}</div>` : ''}
                
                <div class="nutrition-info">
                    <h4>🍽️ 영양 정보 (탄단지)</h4>
                    <div class="nutrition-grid">
                        <div class="nutrition-item">
                            <div class="nutrition-label">탄수화물</div>
                            <div class="nutrition-value">${nutrition.carbohydrate > 0 ? nutrition.carbohydrate + 'g' : '정보없음'}</div>
                        </div>
                        <div class="nutrition-item">
                            <div class="nutrition-label">단백질</div>
                            <div class="nutrition-value">${nutrition.protein > 0 ? nutrition.protein + 'g' : '정보없음'}</div>
                        </div>
                        <div class="nutrition-item">
                            <div class="nutrition-label">지방</div>
                            <div class="nutrition-value">${nutrition.fat > 0 ? nutrition.fat + 'g' : '정보없음'}</div>
                        </div>
                    </div>
                    ${meal.nutritionInfo ? `
                        <div style="margin-top: 10px; font-size: 0.8rem; color: #6c757d;">
                            <strong>원본 영양정보:</strong> ${meal.nutritionInfo}
                        </div>
                    ` : ''}
                    ${nutrition.other.length > 0 ? `
                        <div style="margin-top: 10px; font-size: 0.9rem; color: #6c757d;">
                            <strong>기타 영양소:</strong> ${nutrition.other.join(', ')}
                        </div>
                    ` : ''}
                </div>
            </div>
        `;
    });
    
    mealInfoDiv.innerHTML = html;
}

function getMealIcon(mealType) {
    if (mealType.includes('조식') || mealType.includes('아침')) return '🌅';
    if (mealType.includes('중식') || mealType.includes('점심')) return '🍽️';
    if (mealType.includes('석식') || mealType.includes('저녁')) return '🌙';
    return '🍴';
}

function cleanMenuText(menuText) {
    return menuText
        .replace(/\d+\./g, '') // 숫자와 점 제거
        .replace(/\([^)]*\)/g, '') // 괄호와 내용 제거 (알레르기 정보 등)
        .replace(/<br\s*\/?>/g, '<br>') // br 태그 정규화
        .replace(/\s+/g, ' ') // 여러 공백을 하나로
        .trim();
}

function formatDate(dateString) {
    const date = new Date(dateString + 'T00:00:00');
    const options = { 
        year: 'numeric', 
        month: 'long', 
        day: 'numeric',
        weekday: 'long'
    };
    return date.toLocaleDateString('ko-KR', options);
}

function showLoading() {
    loadingDiv.classList.remove('hidden');
    mealInfoDiv.innerHTML = '';
}

function hideLoading() {
    loadingDiv.classList.add('hidden');
}

function showError() {
    hideLoading();
    errorDiv.classList.remove('hidden');
    mealInfoDiv.innerHTML = '';
}

function hideError() {
    errorDiv.classList.add('hidden');
}
