#!/usr/bin/env python3
"""
Temporal Evaluation Script using Wayback Machine
Compares detector performance on 2019 archived versions vs current versions
"""

import json
import requests
import time
from pathlib import Path
from typing import Dict, Set, Optional
from datetime import datetime
from collections import defaultdict

# Wayback Machine API endpoint
WAYBACK_API = "http://archive.org/wayback/available"

def get_wayback_url(url: str, year: int = 2019, month: int = 6) -> Optional[str]:
    """
    Get archived URL from Wayback Machine for a specific year/month
    
    Args:
        url: Original URL
        year: Year to retrieve (default 2019)
        month: Month to retrieve (default 6 for mid-year)
    
    Returns:
        Archived URL if available, None otherwise
    
    Note: Mathur et al. (2019) likely collected data in early-mid 2019.
    Using June 2019 as midpoint for better accuracy.
    """
    try:
        # Try to find snapshot from the specified year/month
        timestamp = f"{year}{month:02d}01"  # First day of specified month
        
        # Try multiple timestamps for better coverage
        timestamps_to_try = [
            f"{year}{month:02d}01",      # Requested month
            f"{year}{month:02d}15",      # Mid-month
            f"{year}0601",                # June (mid-year)
            f"{year}0301",                # March
            f"{year}0901",                # September
        ]
        
        best_snapshot = None
        best_timestamp_diff = float('inf')
        
        for ts in timestamps_to_try:
            params = {
                'url': url,
                'timestamp': ts
            }
            
            response = requests.get(WAYBACK_API, params=params, timeout=10)
            
            if response.status_code == 200:
                data = response.json()
                
                if 'archived_snapshots' in data and 'closest' in data['archived_snapshots']:
                    snapshot = data['archived_snapshots']['closest']
                    if snapshot['available']:
                        archived_timestamp = snapshot['timestamp']
                        snapshot_year = int(archived_timestamp[:4])
                        
                        # Only accept snapshots from the target year
                        if snapshot_year == year:
                            # Calculate how close this snapshot is to our target
                            target = int(ts)
                            actual = int(archived_timestamp[:8])
                            diff = abs(actual - target)
                            
                            if diff < best_timestamp_diff:
                                best_snapshot = snapshot['url']
                                best_timestamp_diff = diff
        
        if best_snapshot:
            print(f"  Found snapshot from {year}")
            return best_snapshot
        
        print(f"  No archive found for {year}")
        return None
        
    except Exception as e:
        print(f"  Error accessing Wayback Machine: {e}")
        return None


def run_detector_on_url(url: str, backend_url: str = 'http://localhost:3000') -> Set[str]:
    """Run the detector via HTTP API"""
    try:
        response = requests.post(
            f'{backend_url}/api/analyze',
            json={'url': url},
            timeout=90
        )
        
        if response.status_code != 200:
            print(f"    API Error {response.status_code}")
            return set()
        
        api_response = response.json()
        
        if not api_response.get('success'):
            print(f"    API returned success=false")
            return set()
        
        result = api_response.get('result', {})
        detected = set()
        
        for detection in result.get('detections', []):
            pattern_type = detection['type'].lower().replace(' ', '_')
            detected.add(pattern_type)
        
        print(f"    Detected {len(detected)} patterns: {detected}")
        return detected
        
    except requests.exceptions.Timeout:
        print(f"    Timeout")
        return set()
    except Exception as e:
        print(f"    Exception: {e}")
        return set()


def load_ground_truth(filepath: str) -> Dict[str, Set[str]]:
    """Load ground truth from JSON file"""
    with open(filepath, 'r', encoding='utf-8') as f:
        data = json.load(f)
    
    ground_truth = {}
    
    # Handle list format (like ground_truth_full.json)
    if isinstance(data, list):
        for entry in data:
            url = entry['url']
            patterns = set()
            
            # Extract pattern types from the nested structure
            for pattern_type, instances in entry.get('patterns', {}).items():
                if instances:  # If there are instances of this pattern
                    patterns.add(pattern_type)
            
            ground_truth[url] = patterns
    
    return ground_truth


def get_stratified_sample(ground_truth: Dict[str, Set[str]], 
                         pattern_types: list, 
                         samples_per_pattern: int) -> list:
    """
    Get stratified sample with equal representation of each pattern type
    
    Args:
        ground_truth: Dict mapping URLs to their pattern sets
        pattern_types: List of pattern types to sample
        samples_per_pattern: Number of URLs to sample per pattern type
    
    Returns:
        List of sampled URLs
    """
    # Group URLs by pattern type
    urls_by_pattern = {pt: [] for pt in pattern_types}
    
    for url, patterns in ground_truth.items():
        for pattern_type in pattern_types:
            if pattern_type in patterns:
                urls_by_pattern[pattern_type].append(url)
    
    # Print distribution
    print("\nPattern distribution in ground truth:")
    for pattern_type in pattern_types:
        count = len(urls_by_pattern[pattern_type])
        print(f"  {pattern_type:20s}: {count:4d} URLs")
    
    # Sample from each pattern type
    import random
    sampled_urls = []
    
    print(f"\nSampling {samples_per_pattern} URLs per pattern type:")
    for pattern_type in pattern_types:
        available = urls_by_pattern[pattern_type]
        
        if len(available) < samples_per_pattern:
            print(f"  {pattern_type:20s}: Only {len(available)} available (requested {samples_per_pattern})")
            sampled = available
        else:
            sampled = random.sample(available, samples_per_pattern)
            print(f"  {pattern_type:20s}: Sampled {len(sampled)} URLs")
        
        sampled_urls.extend(sampled)
    
    # Remove duplicates (URLs that have multiple pattern types)
    sampled_urls = list(set(sampled_urls))
    
    print(f"\nTotal unique URLs after stratified sampling: {len(sampled_urls)}")
    
    return sampled_urls


def calculate_metrics(detected: Set[str], expected: Set[str], pattern_types: list) -> Dict:
    """Calculate precision, recall, F1 for each pattern type and overall"""
    
    metrics = {
        'overall': {'tp': 0, 'fp': 0, 'fn': 0, 'tn': 0},
        'per_pattern': {}
    }
    
    for pattern_type in pattern_types:
        is_detected = pattern_type in detected
        is_expected = pattern_type in expected
        
        if is_detected and is_expected:
            metrics['overall']['tp'] += 1
        elif is_detected and not is_expected:
            metrics['overall']['fp'] += 1
        elif not is_detected and is_expected:
            metrics['overall']['fn'] += 1
        else:
            metrics['overall']['tn'] += 1
    
    # Calculate precision, recall, F1
    tp = metrics['overall']['tp']
    fp = metrics['overall']['fp']
    fn = metrics['overall']['fn']
    
    precision = tp / (tp + fp) if (tp + fp) > 0 else 0
    recall = tp / (tp + fn) if (tp + fn) > 0 else 0
    f1 = 2 * (precision * recall) / (precision + recall) if (precision + recall) > 0 else 0
    
    metrics['overall']['precision'] = precision
    metrics['overall']['recall'] = recall
    metrics['overall']['f1'] = f1
    
    return metrics


def evaluate_temporal_comparison(ground_truth: Dict, urls: list, backend_url: str, resume_file: Optional[Path] = None):
    """
    Evaluate detector on both archived (2019) and current (2026) versions
    Saves incrementally after each URL to preserve results if interrupted.
    If resume_file is set, loads that file and only processes URLs not yet in comparison.
    """
    
    pattern_types = ['fake_urgency', 'confirmshaming', 'preselection', 'forced_action', 'misdirection']
    
    results_dir = Path(__file__).parent / 'ground-truth'
    results_dir.mkdir(exist_ok=True)
    
    if resume_file and resume_file.exists():
        # Resume: load existing results and skip completed URLs
        with open(resume_file, 'r', encoding='utf-8') as f:
            results = json.load(f)
        completed_urls = {c['url'] for c in results['comparison']}
        all_urls = results['metadata'].get('url_list', [u for u in urls])
        urls = [u for u in all_urls if u not in completed_urls]
        output_file = resume_file
        print(f"\n[RESUME] Loaded {len(results['comparison'])} completed, {len(urls)} URLs remaining")
    else:
        timestamp = int(time.time() * 1000)
        output_file = results_dir / f'temporal_evaluation_{timestamp}.json'
        results = {
            'archived_2019': [],
            'current_2026': [],
            'comparison': [],
            'metadata': {
                'total_urls': len(urls),
                'completed_urls': 0,
                'interrupted': False,
                'timestamp': timestamp,
                'url_list': urls
            }
        }
    
    print(f"\n{'='*80}")
    print("TEMPORAL EVALUATION: 2019 (Archived) vs 2026 (Current)")
    print(f"{'='*80}")
    print("\nFor each URL: (1) detector on 2019 archive, (2) detector on 2026 current, (3) compare.")
    print(f"Results saved incrementally to: {output_file.name}")
    print("Interrupt with Ctrl+C anytime - then resume with: --resume " + output_file.name)
    print()
    
    total_to_process = results['metadata']['total_urls']
    try:
        for i, url in enumerate(urls, 1):
            done = len(results['comparison'])
            print(f"\n[{done + i}/{total_to_process}] Evaluating: {url}")
            print(f"{'-'*80}")
            
            gt_patterns = ground_truth.get(url, set())
            print(f"Ground Truth (2019): {gt_patterns}")
            
            # Get archived URL from 2019
            print("\n1. Getting 2019 archived version...")
            archived_url = get_wayback_url(url, year=2019)
            
            detected_2019 = set()
            if archived_url:
                print(f"   Running detector on archived version...")
                detected_2019 = run_detector_on_url(archived_url, backend_url)
            else:
                print(f"   Skipping - no archive available")
            
            # Analyze current version (2026) — always run for each URL
            print("\n2. Running detector on current version (2026)...")
            detected_2026 = run_detector_on_url(url, backend_url)
            
            # Calculate metrics
            metrics_2019 = calculate_metrics(detected_2019, gt_patterns, pattern_types) if detected_2019 else None
            metrics_2026 = calculate_metrics(detected_2026, gt_patterns, pattern_types)
            
            # Detailed comparison analysis
            patterns_disappeared = gt_patterns - detected_2026
            patterns_added = detected_2026 - gt_patterns
            
            # Categorize missing detections
            detector_bugs = set()  # Patterns that should be detected but aren't (even in 2019)
            website_changes = set()  # Patterns that were detected in 2019 but not in 2026
            true_positives_2019 = set()  # Patterns correctly detected in 2019
            false_negatives_persistent = set()  # Patterns missing in both 2019 and 2026
            
            for pattern in gt_patterns:
                pattern_in_2019 = pattern in detected_2019
                pattern_in_2026 = pattern in detected_2026
                
                if pattern_in_2019 and pattern_in_2026:
                    true_positives_2019.add(pattern)  # Correctly detected in both
                elif pattern_in_2019 and not pattern_in_2026:
                    website_changes.add(pattern)  # Website changed, not a bug
                elif not pattern_in_2019 and not pattern_in_2026:
                    if archived_url:
                        detector_bugs.add(pattern)  # Should have found it in 2019 archive
                    else:
                        false_negatives_persistent.add(pattern)  # Can't verify without archive
                elif not pattern_in_2019 and pattern_in_2026:
                    # Interesting case: not in GT but detected now (false positive or GT error)
                    pass
            
            comparison = {
                'url': url,
                'ground_truth': list(gt_patterns),
                'detected_2019': list(detected_2019),
                'detected_2026': list(detected_2026),
                'archived_url': archived_url,
                'patterns_disappeared': list(patterns_disappeared),
                'patterns_added': list(patterns_added),
                'detector_bugs': list(detector_bugs),
                'website_changes': list(website_changes),
                'true_positives_2019': list(true_positives_2019),
                'false_negatives_persistent': list(false_negatives_persistent),
                'metrics_2019': metrics_2019,
                'metrics_2026': metrics_2026,
                'has_archive': archived_url is not None
            }
            
            results['comparison'].append(comparison)
            
            # INCREMENTAL SAVE: Save after each URL
            results['metadata']['completed_urls'] = i
            with open(output_file, 'w', encoding='utf-8') as f:
                json.dump(results, f, indent=2, ensure_ascii=False)
            
            # Print detailed summary
            print(f"\n3. Comparison Summary:")
            print(f"   Ground Truth (2019): {gt_patterns}")
            print(f"   Detected (archived): {detected_2019}")
            print(f"   Detected (current):  {detected_2026}")
            
            if true_positives_2019:
                print(f"   Correctly detected (2019): {true_positives_2019}")
            
            if website_changes:
                print(f"   Website changed (not a bug): {website_changes}")
            
            if detector_bugs:
                print(f"   DETECTOR BUG (missed in 2019): {detector_bugs}")
            
            if false_negatives_persistent:
                print(f"   Persistent miss (no archive to verify): {false_negatives_persistent}")
            
            if patterns_added:
                print(f"   New patterns (not in GT): {patterns_added}")
            
            print(f"\n   Progress saved ({len(results['comparison'])}/{total_to_process} completed)")
            
            # Wait between requests to be nice to servers
            time.sleep(3)
    
    except KeyboardInterrupt:
        print("\n\n" + "="*80)
        print("⚠️  EVALUATION INTERRUPTED BY USER")
        print("="*80)
        
        results['metadata']['interrupted'] = True
        results['metadata']['completed_urls'] = len(results['comparison'])
        
        # Save partial results
        with open(output_file, 'w', encoding='utf-8') as f:
            json.dump(results, f, indent=2, ensure_ascii=False)
        
        print(f"\nPartial results saved: {len(results['comparison'])}/{total_to_process} URLs completed")
        print(f"File: {output_file}")
        print("\nTo resume, run:")
        print(f"  python evaluate_with_wayback.py --resume {output_file.name} --ground-truth <same-as-before>")
        return results
    
    # Mark as completed successfully
    results['metadata']['interrupted'] = False
    results['metadata']['completed_urls'] = len(urls)
    
    # Calculate aggregate statistics
    total_with_archive = sum(1 for r in results['comparison'] if r['has_archive'])
    total_detector_bugs = sum(len(r['detector_bugs']) for r in results['comparison'])
    total_website_changes = sum(len(r['website_changes']) for r in results['comparison'])
    total_true_positives = sum(len(r['true_positives_2019']) for r in results['comparison'])
    total_gt_patterns = sum(len(r['ground_truth']) for r in results['comparison'])
    
    print(f"\n{'='*80}")
    print("AGGREGATE RESULTS")
    print(f"{'='*80}")
    print(f"Total URLs evaluated: {len(urls)}")
    print(f"URLs with 2019 archive: {total_with_archive}")
    print(f"URLs without archive: {len(urls) - total_with_archive}")
    
    print(f"\n📊 Detection Analysis:")
    print(f"   Total patterns in ground truth: {total_gt_patterns}")
    print(f"   ✅ Correctly detected (2019):   {total_true_positives} ({100*total_true_positives/total_gt_patterns:.1f}%)")
    print(f"   🔄 Website changes (not bugs):   {total_website_changes} ({100*total_website_changes/total_gt_patterns:.1f}%)")
    print(f"   ❌ Detector bugs (missed 2019):  {total_detector_bugs} ({100*total_detector_bugs/total_gt_patterns:.1f}%)")
    
    if total_detector_bugs > 0:
        print(f"\n⚠️  WARNING: {total_detector_bugs} confirmed detector bugs found!")
        print(f"   These patterns were in ground truth AND in 2019 archive, but detector missed them.")
    else:
        print(f"\n✅ No confirmed detector bugs!")
        print(f"   All missing detections are due to website changes, not detector failures.")
    
    # Save final results
    with open(output_file, 'w', encoding='utf-8') as f:
        json.dump(results, f, indent=2, ensure_ascii=False)
    
    print(f"\nResults saved to: {output_file}")
    
    return results


def main():
    import argparse
    
    # Parse command-line arguments
    parser = argparse.ArgumentParser(
        description='Temporal evaluation of dark pattern detector using Wayback Machine'
    )
    
    parser.add_argument(
        '--ground-truth',
        type=str,
        default='ground_truth_full.json',
        help='Ground truth filename in data/ground-truth/ (default: ground_truth_full.json)'
    )
    
    parser.add_argument(
        '--use-curated',
        action='store_true',
        help='Use pre-curated dataset with verified archives'
    )
    
    parser.add_argument(
        '--backend',
        type=str,
        default='http://localhost:3000',
        help='Backend API URL (default: http://localhost:3000)'
    )
    
    parser.add_argument(
        '--resume',
        type=str,
        default=None,
        metavar='FILE',
        help='Resume from a previous run: path to temporal_evaluation_*.json (e.g. temporal_evaluation_1771000431811.json)'
    )
    
    args = parser.parse_args()
    
    print("="*80)
    print("TEMPORAL EVALUATION WITH WAYBACK MACHINE")
    print("="*80)
    
    # Resume mode: load existing file and continue
    if args.resume:
        results_dir = Path(__file__).parent / 'ground-truth'
        resume_path = Path(args.resume) if Path(args.resume).is_absolute() else results_dir / args.resume
        if not resume_path.exists():
            print(f"\nResume file not found: {resume_path}")
            print(f"Look in: {results_dir}")
            return
        with open(resume_path, 'r', encoding='utf-8') as f:
            existing = json.load(f)
        url_list = existing['metadata'].get('url_list', [])
        if not url_list:
            print("\nResume file has no url_list in metadata; cannot resume this file.")
            return
        data_dir = Path(__file__).parent.parent / 'data'
        gt_file = data_dir / 'ground-truth' / (args.ground_truth or 'ground_truth_full.json')
        if not gt_file.exists():
            print(f"\nGround truth file not found: {gt_file} (use --ground-truth to match original run)")
            return
        ground_truth = load_ground_truth(str(gt_file))
        print(f"\nResuming: {resume_path.name}")
        print(f"Ground truth: {gt_file.name}")
        backend_url = args.backend
        input("\nPress Enter when backend server is ready...")
        evaluate_temporal_comparison(ground_truth, url_list, backend_url, resume_file=resume_path)
        print("\nEvaluation run (resume) finished.")
        return
    
    # Determine ground truth file
    data_dir = Path(__file__).parent.parent / 'data'
    
    if args.use_curated:
        gt_file = data_dir / 'ground-truth' / 'curated_evaluation_dataset.json'
        if not gt_file.exists():
            print(f"\n✗ Curated dataset not found: {gt_file}")
            print("\nCreate it first by running: python curate_dataset.py")
            return
    else:
        gt_file = data_dir / 'ground-truth' / args.ground_truth
        if not gt_file.exists():
            print(f"\n✗ Ground truth file not found: {gt_file}")
            print(f"\nAvailable files in {data_dir / 'ground-truth'}:")
            for f in (data_dir / 'ground-truth').glob('ground_truth*.json'):
                print(f"  - {f.name}")
            return
    
    print(f"\nUsing ground truth: {gt_file.name}")
    print(f"Loading from: {gt_file}")
    ground_truth = load_ground_truth(str(gt_file))
    print(f"Loaded {len(ground_truth)} URLs with annotations")
    
    # Check if curated dataset exists
    curated_file = data_dir / 'ground-truth' / 'curated_evaluation_dataset.json'
    
    # Pattern types
    pattern_types = ['fake_urgency', 'confirmshaming', 'preselection', 'forced_action', 'misdirection']
    
    # Store backend URL from args
    backend_url_arg = args.backend
    
    # Choose dataset source
    print("\nDataset options:")
    if curated_file.exists():
        print("1. Use curated dataset (pre-verified archives)")
        print("2. Sample from full ground truth (may include non-archived URLs)")
        print("3. Create new curated dataset")
        choice = input("\nChoose (1/2/3, default=1): ").strip() or "1"
    else:
        print("1. Sample from full ground truth")
        print("2. Create curated dataset first (recommended for 200+ URLs)")
        choice = input("\nChoose (1/2, default=2): ").strip() or "2"
    
    # Handle curated dataset
    if choice == "1" and curated_file.exists():
        print(f"\nLoading curated dataset: {curated_file.name}")
        with open(curated_file, 'r', encoding='utf-8') as f:
            curated = json.load(f)
        
        print(f"Curated dataset contains {curated['metadata']['total_urls']} URLs")
        print(f"Pattern distribution:")
        for pt, count in curated['pattern_distribution'].items():
            print(f"  {pt:20s}: {count:3d}")
        
        # Use all URLs from curated dataset
        sample_urls = [entry['url'] for entry in curated['urls']]
        
        print(f"\nUsing all {len(sample_urls)} URLs from curated dataset")
        confirm = input("Continue? (y/n, default=y): ").strip().lower() or "y"
        
        if confirm != 'y':
            print("Aborted.")
            return
    
    elif choice == "3" or (choice == "2" and not curated_file.exists()):
        print("\n⚠️  You need to create a curated dataset first!")
        print("Run: python curate_dataset.py")
        print("\nThis script will:")
        print("  - Check Wayback archives for all URLs")
        print("  - Filter to only archived URLs")
        print("  - Create stratified sample with 40+ URLs per pattern")
        return
    
    else:
        # Original sampling strategy
        print("\nSampling strategy:")
        print("1. Stratified sampling (equal number of each pattern type)")
        print("2. Random sampling")
        choice = input("Choose (1 or 2, default=1): ").strip() or "1"
        
        if choice == "1":
            # Stratified sampling
            print(f"\nHow many URLs per pattern type? (recommend 10-25): ", end='')
            try:
                samples_per_pattern = int(input())
            except:
                samples_per_pattern = 10
                print(f"Using default: {samples_per_pattern}")
            
            sample_urls = get_stratified_sample(ground_truth, pattern_types, samples_per_pattern)
        else:
            # Random sampling
            print(f"\nHow many URLs to test? (recommend 50-100): ", end='')
            try:
                sample_size = int(input())
            except:
                sample_size = 50
                print(f"Using default: {sample_size}")
            
            import random
            sample_urls = random.sample(list(ground_truth.keys()), min(sample_size, len(ground_truth)))
    
    # Backend URL
    backend_url = backend_url_arg
    print(f"\nUsing backend API at: {backend_url}")
    print("Make sure the backend server is running!")
    input("\nPress Enter when server is ready...")
    
    # Run evaluation
    results = evaluate_temporal_comparison(ground_truth, sample_urls, backend_url)
    
    print("\n✅ Evaluation complete!")


if __name__ == '__main__':
    main()
