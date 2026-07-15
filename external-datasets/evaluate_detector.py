"""
Evaluate the dark pattern detector against ground truth datasets
"""

import json
import requests
import sys
import time
from pathlib import Path
from typing import Dict, List, Set
from collections import defaultdict

def load_ground_truth(file_path: str) -> Dict:
    """Load ground truth annotations"""
    with open(file_path, 'r', encoding='utf-8') as f:
        data = json.load(f)
    
    # Convert to dict keyed by URL
    gt_dict = {}
    for entry in data:
        url = entry['url']
        gt_dict[url] = set(entry['patterns'].keys())
    
    return gt_dict

def run_detector_on_url(url: str, backend_url: str = 'http://localhost:3000') -> Set[str]:
    """Run the detector via HTTP API"""
    try:
        # Call the backend API to analyze the URL
        response = requests.post(
            f'{backend_url}/api/analyze',
            json={'url': url},
            timeout=90
        )
        
        if response.status_code != 200:
            print(f"  API Error {response.status_code} for {url}")
            return set()
        
        # Parse response - API returns {success: true, result: {...}}
        api_response = response.json()
        
        if not api_response.get('success'):
            print(f"  API returned success=false")
            return set()
        
        result = api_response.get('result', {})
        detected = set()
        
        for detection in result.get('detections', []):
            # Normalize pattern type to match ground truth format
            pattern_type = detection['type'].lower().replace(' ', '_')
            detected.add(pattern_type)
        
        print(f"  Detected {len(detected)} patterns")
        return detected
        
    except requests.exceptions.Timeout:
        print(f"  Timeout for {url}")
        return set()
    except Exception as e:
        print(f"  Exception for {url}: {e}")
        return set()

def calculate_metrics(tp: int, fp: int, fn: int, tn: int) -> Dict:
    """Calculate evaluation metrics"""
    precision = tp / (tp + fp) if (tp + fp) > 0 else 0
    recall = tp / (tp + fn) if (tp + fn) > 0 else 0
    f1 = 2 * (precision * recall) / (precision + recall) if (precision + recall) > 0 else 0
    accuracy = (tp + tn) / (tp + fp + fn + tn) if (tp + fp + fn + tn) > 0 else 0
    
    return {
        'precision': precision,
        'recall': recall,
        'f1_score': f1,
        'accuracy': accuracy,
        'tp': tp,
        'fp': fp,
        'fn': fn,
        'tn': tn
    }

def evaluate_sample(ground_truth: Dict, sample_urls: List[str], backend_url: str) -> Dict:
    """Evaluate detector on a sample of URLs"""
    
    # Track metrics per pattern type
    pattern_types = ['fake_urgency', 'confirmshaming', 'preselection', 'forced_action', 'misdirection']
    metrics_per_type = {pt: {'tp': 0, 'fp': 0, 'fn': 0, 'tn': 0} for pt in pattern_types}
    
    # Overall metrics
    overall = {'tp': 0, 'fp': 0, 'fn': 0, 'tn': 0}
    
    results = []
    
    print(f"\nEvaluating {len(sample_urls)} URLs...")
    
    for i, url in enumerate(sample_urls, 1):
        print(f"\n[{i}/{len(sample_urls)}] Testing: {url}")
        
        # Get ground truth for this URL
        gt_patterns = ground_truth.get(url, set())
        
        # Run detector
        detected_patterns = run_detector_on_url(url, backend_url)
        
        print(f"  Ground Truth: {gt_patterns}")
        print(f"  Detected: {detected_patterns}")
        
        # Calculate metrics for each pattern type
        for pattern_type in pattern_types:
            gt_has = pattern_type in gt_patterns
            detected = pattern_type in detected_patterns
            
            if gt_has and detected:
                metrics_per_type[pattern_type]['tp'] += 1
                overall['tp'] += 1
            elif not gt_has and detected:
                metrics_per_type[pattern_type]['fp'] += 1
                overall['fp'] += 1
            elif gt_has and not detected:
                metrics_per_type[pattern_type]['fn'] += 1
                overall['fn'] += 1
            else:  # not gt_has and not detected
                metrics_per_type[pattern_type]['tn'] += 1
                overall['tn'] += 1
        
        results.append({
            'url': url,
            'ground_truth': list(gt_patterns),
            'detected': list(detected_patterns),
            'correct': gt_patterns == detected_patterns
        })
    
    # Calculate final metrics
    print("\n" + "="*80)
    print("EVALUATION RESULTS")
    print("="*80)
    
    print("\n--- Overall Metrics ---")
    overall_metrics = calculate_metrics(**overall)
    print(f"Precision: {overall_metrics['precision']:.2%}")
    print(f"Recall: {overall_metrics['recall']:.2%}")
    print(f"F1-Score: {overall_metrics['f1_score']:.2%}")
    print(f"Accuracy: {overall_metrics['accuracy']:.2%}")
    print(f"TP: {overall['tp']}, FP: {overall['fp']}, FN: {overall['fn']}, TN: {overall['tn']}")
    
    print("\n--- Per-Pattern Metrics ---")
    for pattern_type in pattern_types:
        metrics = calculate_metrics(**metrics_per_type[pattern_type])
        print(f"\n{pattern_type.upper()}:")
        print(f"  Precision: {metrics['precision']:.2%}")
        print(f"  Recall: {metrics['recall']:.2%}")
        print(f"  F1-Score: {metrics['f1_score']:.2%}")
        print(f"  TP: {metrics_per_type[pattern_type]['tp']}, "
              f"FP: {metrics_per_type[pattern_type]['fp']}, "
              f"FN: {metrics_per_type[pattern_type]['fn']}")
    
    return {
        'overall': overall_metrics,
        'per_type': {pt: calculate_metrics(**metrics_per_type[pt]) for pt in pattern_types},
        'results': results
    }

def main():
    # Paths
    data_dir = Path(__file__).parent.parent / 'data'
    backend_dir = Path(__file__).parent.parent / 'backend'
    
    # Load ground truth
    print("Loading ground truth...")
    ground_truth = load_ground_truth(data_dir / 'ground-truth' / 'ground_truth_full.json')
    print(f"Loaded {len(ground_truth)} annotated URLs")
    
    # Select sample URLs for testing
    # Start with a small sample (you can increase this)
    sample_size = int(input("\nHow many URLs to test? (recommend starting with 10-50): "))
    
    all_urls = list(ground_truth.keys())
    
    # Filter to only working URLs if desired
    print("\nOptions:")
    print("1. Random sample from all URLs")
    print("2. URLs with specific pattern type")
    print("3. Test local test pages first")
    
    choice = input("Choose option (1-3): ").strip()
    
    if choice == '3':
        # Test local test pages first
        sample_urls = [
            'http://localhost:3000/test-pages/all-patterns.html',
            'http://localhost:3000/test-pages/clean.html',
            'http://localhost:3000/test-pages/confirmshaming.html',
            'http://localhost:3000/test-pages/fake-urgency.html',
            'http://localhost:3000/test-pages/hybrid-test.html'
        ]
        print(f"\nTesting {len(sample_urls)} local test pages")
    elif choice == '2':
        pattern_type = input("Which pattern? (fake_urgency/confirmshaming/preselection/forced_action/misdirection): ").strip()
        sample_urls = [url for url, patterns in ground_truth.items() if pattern_type in patterns][:sample_size]
        print(f"\nSelected {len(sample_urls)} URLs with {pattern_type}")
    else:
        import random
        sample_urls = random.sample(all_urls, min(sample_size, len(all_urls)))
        print(f"\nSelected {len(sample_urls)} random URLs")
    
    # Run evaluation
    backend_url = 'http://localhost:3000'
    print(f"\nUsing backend API at: {backend_url}")
    print("Make sure the backend server is running!")
    input("\nPress Enter when server is ready...")
    
    evaluation = evaluate_sample(ground_truth, sample_urls, backend_url)
    
    # Save results with timestamp
    import time
    timestamp = int(time.time() * 1000)
    output_file = data_dir / 'ground-truth' / f'evaluation_results_{timestamp}.json'
    with open(output_file, 'w', encoding='utf-8') as f:
        json.dump(evaluation, f, indent=2)
    
    print(f"\n\nResults saved to: {output_file}")

if __name__ == '__main__':
    main()
