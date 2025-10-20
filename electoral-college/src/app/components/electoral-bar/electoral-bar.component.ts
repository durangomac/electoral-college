import { Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';

@Component({
  selector: 'app-electoral-bar',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './electoral-bar.component.html',
  styleUrls: ['./electoral-bar.component.scss']
})
export class ElectoralBarComponent {
  @Input() totals: Record<string, number> = {}; // { dem: 270, gop: 268 }
  @Input() colors: Record<string, string> = {}; // { dem: '#1f77b4', gop: '#d62728' }
  get sum() { return Object.values(this.totals).reduce((a,b)=>a+b,0); }
  keys() { return Object.keys(this.totals); }
}
