import { Component, OnInit, OnDestroy, ChangeDetectorRef, NgZone } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, NavigationEnd } from '@angular/router';
import { IonContent } from '@ionic/angular';
import { Subscription } from 'rxjs';
import { filter } from 'rxjs/operators';
import { SqliteStorageService, CuestionarioRegistro } from '../../core/services/sqlite-storage.service';

@Component({
  selector: 'app-gestion-nube',
  templateUrl: './gestion-nube.page.html',
  styleUrls: ['./gestion-nube.page.scss'],
  standalone: true,
  imports: [CommonModule, IonContent],
})
export class GestionNubePage implements OnInit, OnDestroy {
  public cuestionarios: CuestionarioRegistro[] = [];
  private routerSub?: Subscription;
  private sincronizandoEnCurso = false;

  // Estado del modal personalizado tipo Glassmorphism
  public modalConfirmacion = {
    visible: false,
    tipo: 'sincronizado' as 'no-sincronizado' | 'sincronizado' | 'todos-sincronizados',
    titulo: '',
    mensaje: '',
    textoBoton: 'Eliminar',
    accion: async () => {},
  };

  constructor(
    private router: Router,
    private storageService: SqliteStorageService,
    private cdr: ChangeDetectorRef,
    private ngZone: NgZone
  ) {}

  async ngOnInit() {
    await this.cargarRegistros();

    this.routerSub = this.router.events
      .pipe(filter((event) => event instanceof NavigationEnd))
      .subscribe(async () => {
        if (this.router.url.includes('gestion-nube') || this.router.url.includes('sincroniz')) {
          await this.cargarRegistros();
        }
      });
  }

  async ionViewWillEnter() {
    await this.cargarRegistros();
  }

  async ionViewDidEnter() {
    await this.cargarRegistros();
  }

  ngOnDestroy() {
    this.routerSub?.unsubscribe();
  }

  private actualizarVista(lista: CuestionarioRegistro[]) {
    this.ngZone.run(() => {
      this.cuestionarios = [...lista];
      this.cdr.detectChanges();
    });
  }

  public async cargarRegistros() {
    const registrosIniciales = await this.storageService.obtenerCuestionariosLocales();
    this.actualizarVista(registrosIniciales);

    // Segunda lectura de respaldo por si SQLite aún estaba cerrando una escritura previa
    await new Promise((resolve) => setTimeout(resolve, 400));
    const registrosConfirmados = await this.storageService.obtenerCuestionariosLocales();
    this.actualizarVista(registrosConfirmados);
  }

  public hayPendientes(): boolean {
    return this.cuestionarios.some(
      (c) => c.estadoSincronizacion === 'local' || c.estadoSincronizacion === 'error'
    );
  }

  public haySincronizados(): boolean {
    return this.cuestionarios.some((c) => c.estadoSincronizacion === 'sincronizado');
  }

  // Acción del botón circular verde "Sincronizar todo"
  public async sincronizarTodo() {
    if (this.sincronizandoEnCurso) return;

    const pendientes = this.cuestionarios.filter(
      (item) => item.estadoSincronizacion === 'local' || item.estadoSincronizacion === 'error'
    );

    if (pendientes.length === 0) return;

    this.sincronizandoEnCurso = true;
    try {
      for (const item of pendientes) {
        await this.sincronizarItem(item);
      }
    } finally {
      this.sincronizandoEnCurso = false;
      await this.cargarRegistros();
    }
  }

  // Sincronizar un elemento individual y detener animación al terminar
  public async sincronizarItem(item: CuestionarioRegistro) {
    if (item.estadoSincronizacion === 'sincronizado' || item.estadoSincronizacion === 'subiendo') {
      return;
    }

    // 1. Mostrar animación "Subiendo a nube" al instante
    this.ngZone.run(() => {
      this.cuestionarios = this.cuestionarios.map((c) =>
        c.id === item.id ? { ...c, estadoSincronizacion: 'subiendo' } : c
      );
      this.cdr.detectChanges();
    });

    await this.storageService.actualizarEstado(item.id, 'subiendo');

    try {
      await this.storageService.sincronizarEncuestaCompleta(item.id);

      // 2. Si no lanzó error, cambiar visualmente a "Sincronizado" de inmediato
      this.ngZone.run(() => {
        this.cuestionarios = this.cuestionarios.map((c) =>
          c.id === item.id ? { ...c, estadoSincronizacion: 'sincronizado' } : c
        );
        this.cdr.detectChanges();
      });
    } catch (error) {
      console.error(`Error al sincronizar folio ${item.id}:`, error);
      await this.storageService.actualizarEstado(item.id, 'error');

      this.ngZone.run(() => {
        this.cuestionarios = this.cuestionarios.map((c) =>
          c.id === item.id ? { ...c, estadoSincronizacion: 'error' } : c
        );
        this.cdr.detectChanges();
      });
    } finally {
      // 3. Reconfirmar con la base de datos tras dar tiempo a saveToStore()
      await new Promise((resolve) => setTimeout(resolve, 350));
      const actualizados = await this.storageService.obtenerCuestionariosLocales();
      this.actualizarVista(actualizados);
    }
  }

  public async sincronizarTodos() {
    await this.sincronizarTodo();
  }

  // Acción del botón circular rojo "Eliminar sincronizados"
  public eliminarSincronizados() {
    this.modalConfirmacion = {
      visible: true,
      tipo: 'todos-sincronizados',
      titulo: '¿Limpiar cuestionarios sincronizados?',
      mensaje:
        'Se borrarán del dispositivo <b>todos los cuestionarios ya respaldados</b> para liberar espacio. Tus datos en la nube seguirán seguros.',
      textoBoton: 'Limpiar todo',
      accion: async () => {
        await this.storageService.eliminarCuestionariosSincronizados();

        // Quitar de la vista al primer clic
        this.ngZone.run(() => {
          this.cuestionarios = this.cuestionarios.filter(
            (c) => c.estadoSincronizacion !== 'sincronizado'
          );
          this.cdr.detectChanges();
        });

        await new Promise((resolve) => setTimeout(resolve, 300));
        const restantes = await this.storageService.obtenerCuestionariosLocales();
        this.actualizarVista(restantes);
      },
    };
  }

  // Eliminar un cuestionario individual (sincronizado o pendiente)
  public eliminarItem(item: CuestionarioRegistro) {
    const folioLimpio = (item.folio || item.id).toString().replace('FOLIO_', '');

    if (item.estadoSincronizacion === 'sincronizado') {
      this.modalConfirmacion = {
        visible: true,
        tipo: 'sincronizado',
        titulo: '¿Eliminar copia local?',
        mensaje: `El folio <b>${folioLimpio}</b> ya está respaldado en la nube. Se eliminará únicamente de este teléfono.`,
        textoBoton: 'Eliminar',
        accion: async () => {
          await this.ejecutarBorradoIndividual(item.id);
        },
      };
    } else {
      this.modalConfirmacion = {
        visible: true,
        tipo: 'no-sincronizado',
        titulo: '¿Eliminar cuestionario sin sincronizar?',
        mensaje: `El folio <b>${folioLimpio}</b> y sus audios <b>aún no se han subido a la nube</b>. Si lo eliminas, se perderán permanentemente.`,
        textoBoton: 'Sí, eliminar',
        accion: async () => {
          await this.ejecutarBorradoIndividual(item.id);
        },
      };
    }
  }

  private async ejecutarBorradoIndividual(id: string) {
    await this.storageService.eliminarCuestionarioPorId(id);

    // Quitar de la tarjeta visual al primer clic
    this.ngZone.run(() => {
      this.cuestionarios = this.cuestionarios.filter((c) => c.id !== id);
      this.cdr.detectChanges();
    });

    await new Promise((resolve) => setTimeout(resolve, 300));
    const restantes = await this.storageService.obtenerCuestionariosLocales();
    this.actualizarVista(restantes);
  }

  public cerrarModal() {
    this.modalConfirmacion.visible = false;
    this.cdr.detectChanges();
  }

  public async confirmarAccionModal() {
    this.modalConfirmacion.visible = false;
    this.cdr.detectChanges();
    await this.modalConfirmacion.accion();
  }

  public irAInicio() {
    this.router.navigate(['/home']);
  }
}