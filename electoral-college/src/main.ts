import { provideEffects } from '@ngrx/effects';
import { AppEffects } from './app/state/app.effects';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { provideAnimations } from '@angular/platform-browser/animations';
import { AppComponent } from './app/app.component';
import { provideStore } from '@ngrx/store';
import { reducer } from './app/state/app.state';
import { importProvidersFrom } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';

bootstrapApplication(AppComponent, {
  providers: [
    provideRouter([]),
    provideAnimations(),
    provideStore({ app: reducer }),
    provideEffects([AppEffects]),
    importProvidersFrom(FormsModule),
    provideHttpClient(withInterceptorsFromDi()),
  ]
});

